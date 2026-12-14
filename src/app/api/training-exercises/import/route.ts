import { handleApiError, readJson } from "@/lib/api";
import { requireManagementWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getTrainingExercisesProject, updateTrainingExercisesPlayers } from "@/lib/training-exercises-import";
import { comparePlayerChanges, type SharedPlayerFields } from "@/lib/training-player-sync";

export async function POST(request: Request) {
  try {
    const { user, workspace } = await requireManagementWorkspace();
    if (!user.ssoSubject) throw new Error("Link this account to All-in-One before synchronizing players.");
    const body = await readJson<{ projectId?: string; matches?: Record<string, string>; choices?: Record<string, "live" | "exercises"> }>(request);
    if (!body.projectId) throw new Error("Choose a Training Exercises project.");
    const plan = await getTrainingExercisesProject({ username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject, projectId: body.projectId });
    const archivedSeason = await prisma.season.findFirst({ where: { workspaceId: workspace.id, name: plan.session.season, archived: true } });
    if (archivedSeason) throw new Error("This season was removed. It cannot be used for a new training.");
    const players = plan.players ?? [];
    if (!plan.session.team) throw new Error("This training project has no team to link.");
    const binding = await prisma.trainingSyncBinding.findUnique({ where: { workspaceId: workspace.id } });
    if (binding && (binding.ssoSubject !== user.ssoSubject || (!binding.archived && binding.team !== plan.session.team))) throw new Error("This Live Training workspace is already linked to another account or team.");
    if (binding?.archived && binding.team !== plan.session.team && await prisma.training.count({ where: { workspaceId: workspace.id } })) throw new Error("This workspace contains the previous team's training history. Use a separate workspace for another team.");
    if (body.matches && new Set(Object.values(body.matches)).size !== Object.values(body.matches).length) throw new Error("Each Live Training player can only be linked once.");
    if (new Set(players.map((player) => player.id)).size !== players.length) throw new Error("The imported plan contains duplicate player identifiers.");
    const existingPlayers = await prisma.player.findMany({ where: { workspaceId: workspace.id } });
    const remoteUpdates: Array<{ id: string; expected: SharedPlayerFields; value: SharedPlayerFields }> = [];
    const prepared = players.map((player) => {
      if (!player.id || !player.name?.trim()) throw new Error("A player is missing an identifier or name.");
      const existing = existingPlayers.find((item) => item.trainingExercisesId === player.id);
      const named = existingPlayers.find((item) => item.name.trim().toLocaleLowerCase() === player.name.trim().toLocaleLowerCase() && item.id !== existing?.id);
      if (named && (body.matches?.[player.id] !== named.id || named.trainingExercisesId)) throw new Error(`The player ${player.name} already exists without a confirmed link.`);
      if (body.matches?.[player.id] && (!named || body.matches[player.id] !== named.id)) throw new Error(`The player association for ${player.name} is no longer valid. Retry.`);
      const local = existing ?? named;
      const remote: SharedPlayerFields = { name: player.name.trim(), number: player.number || "", position: player.position || "", photo: player.photo || "", active: !player.archived };
      if (remote.number && (!/^\d+$/.test(remote.number) || Number(remote.number) > 999)) throw new Error(`Invalid shirt number for ${player.name}.`);
      if (!local) return { player, local, value: remote };
      const live: SharedPlayerFields = { name: local.name, number: local.shirtNumber == null ? "" : String(local.shirtNumber), position: local.position || "", photo: local.photoDataUrl || "", active: local.active };
      const base = local.trainingExercisesSnapshot as SharedPlayerFields | null;
      const comparison = comparePlayerChanges(base, live, remote);
      let value: SharedPlayerFields;
      if (comparison.kind === "conflict") {
        const choice = body.choices?.[player.id];
        if (choice !== "live" && choice !== "exercises") throw new Error(`Player ${player.name} has conflicting changes. Choose which version to use.`);
        value = choice === "live" ? live : remote;
      } else value = comparison.value;
      if (JSON.stringify(value) !== JSON.stringify(remote)) remoteUpdates.push({ id: player.id, expected: remote, value });
      return { player, local, value };
    });
    const localSeasons = await prisma.season.findMany({ where: { workspaceId: workspace.id, archived: false }, select: { name: true } });
    await updateTrainingExercisesPlayers({ username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject, updates: remoteUpdates, seasons: localSeasons.map((season) => season.name) });
    const result = await prisma.$transaction(async (tx) => {
      await tx.trainingSyncBinding.upsert({ where: { workspaceId: workspace.id }, update: { team: plan.session.team!, archived: false }, create: { workspaceId: workspace.id, ssoSubject: user.ssoSubject!, team: plan.session.team! } });
      for (const name of new Set([...(plan.seasons ?? []), plan.session.season])) {
        if (typeof name !== "string" || !name.trim() || name.length > 100) throw new Error("Invalid imported season.");
        await tx.season.upsert({ where: { workspaceId_name: { workspaceId: workspace.id, name } }, update: { archived: false }, create: { workspaceId: workspace.id, name } });
      }
      const season = await tx.season.findUniqueOrThrow({ where: { workspaceId_name: { workspaceId: workspace.id, name: plan.session.season } } });
      const imported = [];
      for (const { player, local, value } of prepared) {
        const data = { name: value.name, shirtNumber: value.number ? Number(value.number) : null, position: value.position || null, photoDataUrl: value.photo || null, trainingExercisesId: player.id, active: value.active, trainingExercisesSnapshot: value };
        if (local) {
          const changed = await tx.player.updateMany({ where: { id: local.id, workspaceId: workspace.id, updatedAt: local.updatedAt }, data });
          if (changed.count !== 1) throw new Error(`Player ${local.name} changed during synchronization. Reload and retry.`);
          imported.push(await tx.player.findUniqueOrThrow({ where: { id: local.id } }));
        } else imported.push(await tx.player.create({ data: { ...data, workspaceId: workspace.id } }));
      }
      return { season, players: imported };
    });
    return Response.json({ ...result, plan });
  } catch (error) { return handleApiError(error); }
}
