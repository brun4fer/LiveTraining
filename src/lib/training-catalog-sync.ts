import { resumePendingTrainingDeletions } from "@/lib/training-deletion";
import type { Player } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { comparePlayerChanges, type SharedPlayerFields } from "@/lib/training-player-sync";
import { requestTrainingExercises, updateTrainingExercisesPlayers, type ImportedTrainingPlayer } from "@/lib/training-exercises-import";

type Identity = { username: string; workspaceName: string; ssoSubject: string };

export function planTrainingPlayerSync(team: string, catalogPlayers: ImportedTrainingPlayer[], localPlayers: Player[]) {
  const remotePlayers = catalogPlayers.filter((p) => p.team === team);
  const remoteUpdates: Array<{ id: string; expected: SharedPlayerFields; value: SharedPlayerFields }> = [];
  const additions: ImportedTrainingPlayer[] = [];
  const localChanges: Array<{ id: string; updatedAt: Date; externalId: string; value: SharedPlayerFields }> = [];
  const localCreates: Array<{ externalId: string; value: SharedPlayerFields }> = [];
  const remoteFields = (p: ImportedTrainingPlayer): SharedPlayerFields => ({ name: p.name, number: p.number || "", position: p.position || "", photo: p.photo || "", active: !p.archived });
  const localFields = (p: (typeof localPlayers)[number]): SharedPlayerFields => ({ name: p.name, number: p.shirtNumber == null ? "" : String(p.shirtNumber), position: p.position || "", photo: p.photoDataUrl || "", active: p.active });
  const norm = (name: string) => name.trim().toLocaleLowerCase();
  for (const local of localPlayers) {
    if (!local.trainingExercisesId) {
      if (!local.active) continue;
      if (remotePlayers.some((p) => norm(p.name) === norm(local.name))) throw new Error(`Player ${local.name} exists in both applications; use Training Exercises sync in Maintenance to confirm the association.`);
      const value = localFields(local); const externalId = `live-${local.id}`;
      additions.push({ id: externalId, team, name: value.name, number: value.number, position: value.position, photo: value.photo, archived: !value.active });
      localChanges.push({ id: local.id, updatedAt: local.updatedAt, externalId, value });
      continue;
    }
    const remote = remotePlayers.find((p) => p.id === local.trainingExercisesId);
    if (!remote) continue; // Archived players and historical references are not recreated.
    const remoteValue = remoteFields(remote);
    const comparison = comparePlayerChanges(local.trainingExercisesSnapshot as SharedPlayerFields | null, localFields(local), remoteValue);
    if (comparison.kind === "conflict") throw new Error(`Player ${local.name} has conflicting changes; use Training Exercises sync in Maintenance to choose a version.`);
    if (comparison.kind === "to-exercises") remoteUpdates.push({ id: remote.id, expected: remoteValue, value: comparison.value });
    if (comparison.kind !== "unchanged" || !local.trainingExercisesSnapshot) localChanges.push({ id: local.id, updatedAt: local.updatedAt, externalId: remote.id, value: comparison.value });
  }
  for (const remote of remotePlayers) {
    if (localPlayers.some((p) => p.trainingExercisesId === remote.id) || remote.archived) continue;
    if (localPlayers.some((p) => norm(p.name) === norm(remote.name))) throw new Error(`Player ${remote.name} exists in both applications; use Training Exercises sync in Maintenance to confirm the association.`);
    localCreates.push({ externalId: remote.id, value: remoteFields(remote) });
  }
  return { remoteUpdates, additions, localChanges, localCreates };
}

/** Reconciles a workspace only after its owner explicitly links the workspace to a team. */
export async function synchronizeTrainingCatalog(workspaceId: string, identity: Identity, dependencies: { db: typeof prisma; request: typeof requestTrainingExercises; update: typeof updateTrainingExercisesPlayers; resume?: typeof resumePendingTrainingDeletions } = { db: prisma, request: requestTrainingExercises, update: updateTrainingExercisesPlayers, resume: resumePendingTrainingDeletions }) {
  const { db, request, update } = dependencies;
  await dependencies.resume?.(workspaceId, identity);
  const binding = await db.trainingSyncBinding.findUnique({ where: { workspaceId } });
  if (!binding || binding.archived) return { status: "unlinked" as const };
  if (binding.ssoSubject !== identity.ssoSubject) return { status: "different-owner" as const };
  const [catalog, localPlayers, localSeasons] = await Promise.all([
    request<{ players: ImportedTrainingPlayer[]; seasons: string[]; archivedSeasons?: string[]; seasonAliases?: Record<string, string>; teams: string[] }>({ ...identity, action: "catalog" }, "Could not load Training Exercises catalogue."),
    db.player.findMany({ where: { workspaceId } }),
    db.season.findMany({ where: { workspaceId, archived: false }, select: { id: true, name: true, updatedAt: true } }),
  ]);
  const { remoteUpdates, additions, localChanges, localCreates } = planTrainingPlayerSync(binding.team, catalog.players ?? [], localPlayers);
  const snapshot = (binding.seasonSnapshot && typeof binding.seasonSnapshot === "object" && !Array.isArray(binding.seasonSnapshot) ? binding.seasonSnapshot : {}) as Record<string, string>;
  const remoteSeasons = catalog.seasons ?? [];
  const archived = new Set(catalog.archivedSeasons ?? []);
  const candidates = localSeasons.filter((season) => !remoteSeasons.includes(season.name) && archived.has(season.name));
  const operations = candidates.length ? await db.trainingDeletionOperation.findMany({ where: { workspaceId, ssoSubject: identity.ssoSubject, kind: "season", status: "completed", sourceId: { in: candidates.map((season) => season.name) } }, orderBy: { updatedAt: "desc" }, select: { sourceId: true, updatedAt: true } }) : [];
  const restoreSeasons = candidates.map((season) => {
    const deletion = operations.find((operation) => operation.sourceId === season.name);
    if (!deletion || season.updatedAt.getTime() < deletion.updatedAt.getTime()) throw new Error(`Season ${season.name} was removed. Recreate it explicitly before synchronizing.`);
    return season.name;
  });
  for (const season of localSeasons) {
    let name = season.name; const seen = new Set<string>();
    while (catalog.seasonAliases?.[name] && !seen.has(name)) { seen.add(name); name = catalog.seasonAliases[name]; }
    if (name !== season.name && archived.has(name) && !restoreSeasons.includes(name)) throw new Error(`Season ${season.name} refers to removed season ${name}. Resolve the season name before synchronizing.`);
  }
  for (const [seasonId, name] of Object.entries(snapshot)) {
    if (!localSeasons.some((season) => season.id === seasonId || season.name === name) && remoteSeasons.includes(name)) throw new Error(`Season ${name} was removed in Live Training. Restore it before synchronizing; automatic deletion is disabled to protect training projects.`);
  }
  const seasonRenames: Array<{ from: string; to: string }> = [];
  for (const local of localSeasons) {
    const oldName = snapshot[local.id];
    if (!oldName || oldName === local.name) continue;
    if (remoteSeasons.includes(oldName) && remoteSeasons.includes(local.name)) throw new Error(`Both seasons ${oldName} and ${local.name} exist in Training Exercises. Resolve the season conflict before synchronizing.`);
    if (remoteSeasons.includes(oldName)) seasonRenames.push({ from: oldName, to: local.name });
    else if (!remoteSeasons.includes(local.name)) throw new Error(`Season ${oldName} changed in both applications. Resolve the conflict before synchronizing.`);
  }
  const renamed = new Map(seasonRenames.map((entry) => [entry.from, entry.to]));
  const seasons = [...new Set([...remoteSeasons.map((name) => renamed.get(name) ?? name), ...localSeasons.map((s) => s.name)])];
  if (remoteUpdates.length || additions.length || seasonRenames.length || localSeasons.some((season) => !remoteSeasons.includes(season.name))) {
    const result = await update({ ...identity, updates: remoteUpdates, additions, seasons, seasonRenames, restoreSeasons });
    if (!Array.isArray(result.seasons) || seasons.some((season) => !result.seasons!.includes(season))) throw new Error("Training Exercises did not confirm every season. Update both applications and retry synchronization.");
  }
  await db.$transaction(async (tx) => {
    for (const name of seasons) await tx.season.upsert({ where: { workspaceId_name: { workspaceId, name } }, update: { archived: false }, create: { workspaceId, name } });
    for (const change of localChanges) {
      const v = change.value;
      const changed = await tx.player.updateMany({ where: { id: change.id, workspaceId, updatedAt: change.updatedAt }, data: { name: v.name, shirtNumber: v.number ? Number(v.number) : null, position: v.position || null, photoDataUrl: v.photo || null, trainingExercisesId: change.externalId, active: v.active, trainingExercisesSnapshot: v } });
      if (!changed.count) throw new Error(`Player ${v.name} changed during synchronization. Reload and retry.`);
    }
    for (const item of localCreates) {
      const v = item.value;
      await tx.player.create({ data: { workspaceId, name: v.name, shirtNumber: v.number ? Number(v.number) : null, position: v.position || null, photoDataUrl: v.photo || null, trainingExercisesId: item.externalId, active: v.active, trainingExercisesSnapshot: v } });
    }
    const currentSeasons = await tx.season.findMany({ where: { workspaceId, archived: false }, select: { id: true, name: true } });
    await tx.trainingSyncBinding.update({ where: { workspaceId }, data: { seasonSnapshot: Object.fromEntries(currentSeasons.map((season) => [season.id, season.name])) } });
  });
  return { status: "synced" as const };
}
