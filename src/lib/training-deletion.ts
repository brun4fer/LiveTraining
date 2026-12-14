import { prisma } from "@/lib/prisma";
import { requestTrainingExercises, type ImportedTrainingPlayer } from "@/lib/training-exercises-import";

type Kind = "player" | "season" | "team";
type Identity = { username: string; workspaceName: string; ssoSubject: string };
type Request = { operationId: string; kind: Kind; id: string; deleteAssociated: boolean; origin: "source" | "live" };
type Catalogue = { players: ImportedTrainingPlayer[]; seasons: string[]; teams: string[] };

/** Complete a persisted operation. The remote action and local transaction are idempotent. */
async function finish(operationId: string, identity: Identity) {
  const operation = await prisma.trainingDeletionOperation.findUniqueOrThrow({ where: { id: operationId } });
  if (operation.ssoSubject !== identity.ssoSubject) throw new Error("This deletion belongs to another account.");
  if (operation.status === "completed") return;
  if (operation.sourceId) {
    await requestTrainingExercises({ ...identity, action: "delete-catalog", deletion: { operationId: operation.id, kind: operation.kind, id: operation.sourceId, deleteAssociated: operation.deleteAssociated } }, "Training Exercises could not complete the deletion. Retry the same action.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${operation.workspaceId}))`;
    const claimed = await tx.trainingDeletionOperation.updateMany({ where: { id: operation.id, status: "pending", workspaceId: operation.workspaceId }, data: { status: "completed" } });
    if (!claimed.count) return;
    if (operation.kind === "player" && operation.localId) {
      if (operation.deleteAssociated) {
        await tx.playerAction.deleteMany({ where: { playerId: operation.localId, training: { workspaceId: operation.workspaceId } } });
        await tx.trainingPlayer.deleteMany({ where: { playerId: operation.localId, training: { workspaceId: operation.workspaceId } } });
        await tx.player.deleteMany({ where: { id: operation.localId, workspaceId: operation.workspaceId } });
      } else await tx.player.updateMany({ where: { id: operation.localId, workspaceId: operation.workspaceId }, data: { active: false } });
    }
    if (operation.kind === "season" && operation.localId) {
      if (operation.deleteAssociated) {
        const trainings = await tx.training.findMany({ where: { workspaceId: operation.workspaceId, seasonId: operation.localId }, select: { id: true } });
        await tx.wirelessCameraConnection.deleteMany({ where: { workspaceId: operation.workspaceId, trainingId: { in: trainings.map((item) => item.id) } } });
        await tx.training.deleteMany({ where: { workspaceId: operation.workspaceId, seasonId: operation.localId } });
        await tx.season.deleteMany({ where: { id: operation.localId, workspaceId: operation.workspaceId } });
      } else await tx.season.updateMany({ where: { id: operation.localId, workspaceId: operation.workspaceId }, data: { archived: true } });
      const binding = await tx.trainingSyncBinding.findUnique({ where: { workspaceId: operation.workspaceId } });
      if (binding?.seasonSnapshot && typeof binding.seasonSnapshot === "object" && !Array.isArray(binding.seasonSnapshot)) {
        const snapshot = { ...(binding.seasonSnapshot as Record<string, string>) }; delete snapshot[operation.localId];
        await tx.trainingSyncBinding.update({ where: { workspaceId: operation.workspaceId }, data: { seasonSnapshot: snapshot } });
      }
    }
    if (operation.kind === "team" && operation.localId === operation.workspaceId) {
      const ids = Array.isArray(operation.remotePlayerIds) ? operation.remotePlayerIds.filter((item): item is string => typeof item === "string") : [];
      if (operation.deleteAssociated) {
        const trainings = await tx.training.findMany({ where: { workspaceId: operation.workspaceId }, select: { id: true } });
        await tx.wirelessCameraConnection.deleteMany({ where: { workspaceId: operation.workspaceId, trainingId: { in: trainings.map((item) => item.id) } } });
        await tx.training.deleteMany({ where: { workspaceId: operation.workspaceId } });
        const linkedPlayers = await tx.player.findMany({ where: { workspaceId: operation.workspaceId, trainingExercisesId: { in: ids } }, select: { id: true } });
        const playerIds = linkedPlayers.map((item) => item.id);
        await tx.playerAction.deleteMany({ where: { playerId: { in: playerIds }, training: { workspaceId: operation.workspaceId } } });
        await tx.trainingPlayer.deleteMany({ where: { playerId: { in: playerIds }, training: { workspaceId: operation.workspaceId } } });
        await tx.player.deleteMany({ where: { id: { in: playerIds }, workspaceId: operation.workspaceId } });
      }
      if (!operation.deleteAssociated && ids.length) await tx.player.updateMany({ where: { workspaceId: operation.workspaceId, trainingExercisesId: { in: ids } }, data: { active: false } });
      await tx.trainingSyncBinding.updateMany({ where: { workspaceId: operation.workspaceId, ssoSubject: operation.ssoSubject, team: operation.team ?? "" }, data: { archived: true } });
    }
  }, { timeout: 20000 });
}

export async function resumePendingTrainingDeletions(workspaceId: string, identity: Identity) {
  const pending = await prisma.trainingDeletionOperation.findMany({ where: { workspaceId, status: "pending" }, orderBy: { createdAt: "asc" } });
  for (const operation of pending) {
    if (operation.ssoSubject !== identity.ssoSubject) throw new Error("A deletion from another account is pending. Sign in with the account that started it.");
    await finish(operation.id, identity);
  }
}

export async function deleteTrainingItem(workspaceId: string, identity: Identity, input: Request) {
  if (typeof input.operationId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.operationId) || !["player", "season", "team"].includes(input.kind) || typeof input.id !== "string" || !input.id || input.id.length > 200 || typeof input.deleteAssociated !== "boolean") throw new Error("Invalid deletion request.");
  const prior = await prisma.trainingDeletionOperation.findUnique({ where: { id: input.operationId } });
  if (prior) {
    if (prior.workspaceId !== workspaceId || prior.ssoSubject !== identity.ssoSubject || prior.kind !== input.kind || prior.deleteAssociated !== input.deleteAssociated || (input.origin === "source" || input.kind === "team" ? prior.sourceId !== input.id : prior.localId !== input.id)) throw new Error("The deletion request does not match the previous attempt.");
    await finish(prior.id, identity); return;
  }
  await resumePendingTrainingDeletions(workspaceId, identity);
  const [binding, catalog] = await Promise.all([
    prisma.trainingSyncBinding.findUnique({ where: { workspaceId } }),
    requestTrainingExercises<Catalogue>({ ...identity, action: "catalog" }, "Could not verify Training Exercises. Nothing was deleted."),
  ]);
  if (binding && binding.ssoSubject !== identity.ssoSubject) throw new Error("This workspace is linked to a different All-in-One account.");
  let sourceId = ""; let localId: string | null = null; let team: string | null = null; let remotePlayerIds: string[] = [];
  if (input.kind === "player") {
    const local = input.origin === "live" ? await prisma.player.findFirst({ where: { id: input.id, workspaceId } }) : await prisma.player.findFirst({ where: { trainingExercisesId: input.id, workspaceId } });
    const remote = input.origin === "source" ? catalog.players.find((p) => p.id === input.id) : local?.trainingExercisesId ? catalog.players.find((p) => p.id === local.trainingExercisesId) : undefined;
    if (input.origin === "source" && !remote || input.origin === "live" && !local) throw new Error("Player not found.");
    if (!local && remote && await prisma.player.findFirst({ where: { workspaceId, trainingExercisesId: null, name: { equals: remote.name, mode: "insensitive" } } })) throw new Error("A player with this name exists without a confirmed association. Link the players before deleting.");
    if (!remote && local && catalog.players.some((p) => p.name.trim().toLocaleLowerCase() === local.name.trim().toLocaleLowerCase() && (!binding || p.team === binding.team))) throw new Error("A player with this name exists without a confirmed association. Link the players before deleting.");
    sourceId = remote?.id ?? ""; localId = local?.id ?? null; team = remote?.team ?? null;
  } else if (input.kind === "season") {
    const local = input.origin === "live" ? await prisma.season.findFirst({ where: { id: input.id, workspaceId } }) : await prisma.season.findFirst({ where: { name: input.id, workspaceId } });
    const name = input.origin === "source" ? input.id : local?.name;
    if (!name || input.origin === "live" && !local || input.origin === "source" && !catalog.seasons.includes(name)) throw new Error("Season not found.");
    sourceId = catalog.seasons.includes(name) ? name : ""; localId = local?.id ?? null;
  } else {
    if (!catalog.teams.includes(input.id)) throw new Error("Team not found in Training Exercises.");
    if (input.origin === "live" && (!binding || binding.archived || binding.team !== input.id)) throw new Error("This team is not linked to the Live Training workspace.");
    sourceId = input.id; team = input.id;
    if (binding && !binding.archived && binding.team === team) { localId = workspaceId; remotePlayerIds = catalog.players.filter((p) => p.team === team).map((p) => p.id); }
  }
  let operation;
  try {
    operation = await prisma.trainingDeletionOperation.create({ data: { id: input.operationId, workspaceId, ssoSubject: identity.ssoSubject, kind: input.kind, sourceId, localId, team, remotePlayerIds, deleteAssociated: input.deleteAssociated } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new Error("Another deletion is in progress. Synchronize and try again.");
    throw error;
  }
  try { await finish(operation.id, identity); }
  catch (error) { throw new Error(`Deletion was not completed in both applications. Retry or open synchronization. ${error instanceof Error ? error.message : ""}`); }
}
