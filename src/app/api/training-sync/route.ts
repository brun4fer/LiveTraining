import { handleApiError, readJson } from "@/lib/api";
import { requireManagementWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requestTrainingExercises, type ImportedTrainingPlayer } from "@/lib/training-exercises-import";
import { comparePlayerChanges, type SharedPlayerFields } from "@/lib/training-player-sync";
import { synchronizeTrainingCatalog } from "@/lib/training-catalog-sync";

export async function GET() {
  try {
    const { user, workspace } = await requireManagementWorkspace();
    if (!user.ssoSubject) throw new Error("Sign in through All-in-One in both applications first.");
    const identity = { username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject };
    const [binding, catalog, localPlayers] = await Promise.all([prisma.trainingSyncBinding.findUnique({ where: { workspaceId: workspace.id } }), requestTrainingExercises<{ teams: string[]; players: ImportedTrainingPlayer[] }>({ ...identity, action: "catalog" }, "Could not load teams."), prisma.player.findMany({ where: { workspaceId: workspace.id }, select: { id: true, name: true, shirtNumber: true, position: true, active: true, photoDataUrl: true, trainingExercisesSnapshot: true, trainingExercisesId: true } })]);
    if (binding && binding.ssoSubject !== user.ssoSubject) throw new Error("This workspace is linked to a different All-in-One account.");
    const candidates = binding && !binding.archived ? (catalog.players ?? []).filter((player) => player.team === binding.team).flatMap((player) => localPlayers.filter((local) => {
      if (local.trainingExercisesId && local.trainingExercisesId !== player.id) return false;
      if (!local.trainingExercisesId) return !localPlayers.some((other) => other.trainingExercisesId === player.id) && local.name.trim().toLocaleLowerCase() === player.name.trim().toLocaleLowerCase();
      const live: SharedPlayerFields = { name: local.name, number: local.shirtNumber == null ? "" : String(local.shirtNumber), position: local.position || "", photo: local.photoDataUrl || "", active: local.active };
      const remote: SharedPlayerFields = { name: player.name, number: player.number || "", position: player.position || "", photo: player.photo || "", active: !player.archived };
      return comparePlayerChanges(local.trainingExercisesSnapshot as SharedPlayerFields | null, live, remote).kind === "conflict";
    }).map((local) => ({ remote: { id: player.id, name: player.name, number: player.number || "", position: player.position || "", photo: player.photo || "", active: !player.archived }, local: { id: local.id, name: local.name, number: local.shirtNumber == null ? "" : String(local.shirtNumber), position: local.position || "", photo: local.photoDataUrl || "", active: local.active } }))) : [];
    return Response.json({ team: binding?.archived ? null : binding?.team ?? null, teams: catalog.teams ?? [], candidates });
  } catch (error) { return handleApiError(error); }
}

export async function POST(request: Request) {
  try {
    const { user, workspace } = await requireManagementWorkspace();
    if (!user.ssoSubject) throw new Error("Sign in through All-in-One in both applications first.");
    const input = await readJson<{ team?: string }>(request);
    const identity = { username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject };
    const binding = await prisma.trainingSyncBinding.findUnique({ where: { workspaceId: workspace.id } });
    if (binding && (binding.ssoSubject !== user.ssoSubject || (!binding.archived && input.team && binding.team !== input.team))) throw new Error("This workspace is already linked to another account or team.");
    if (!binding || binding.archived) {
      const catalog = await requestTrainingExercises<{ teams: string[] }>({ ...identity, action: "catalog" }, "Could not load teams.");
      if (!input.team || !catalog.teams?.includes(input.team)) throw new Error("Select a team from Training Exercises.");
      if (binding?.archived && binding.team !== input.team && await prisma.training.count({ where: { workspaceId: workspace.id } })) throw new Error("This workspace contains the previous team's training history. Use a separate workspace for another team.");
      if (binding) await prisma.trainingSyncBinding.update({ where: { workspaceId: workspace.id }, data: { team: input.team, archived: false } });
      else await prisma.trainingSyncBinding.create({ data: { workspaceId: workspace.id, ssoSubject: user.ssoSubject, team: input.team } });
    }
    return Response.json(await synchronizeTrainingCatalog(workspace.id, identity));
  } catch (error) { return handleApiError(error); }
}
