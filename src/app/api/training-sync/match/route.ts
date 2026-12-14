import { handleApiError, readJson } from "@/lib/api";
import { requireManagementWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requestTrainingExercises, updateTrainingExercisesPlayers, type ImportedTrainingPlayer } from "@/lib/training-exercises-import";
import type { SharedPlayerFields } from "@/lib/training-player-sync";

export async function POST(request: Request) {
  try {
    const { user, workspace } = await requireManagementWorkspace();
    if (!user.ssoSubject) throw new Error("Sign in through All-in-One first.");
    const input = await readJson<{ localId?: string; remoteId?: string; choice?: "live" | "exercises" }>(request);
    if (!input.localId || !input.remoteId || !["live", "exercises"].includes(input.choice || "")) throw new Error("Select both players and the version to keep.");
    const identity = { username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject };
    const [binding, local, catalogue] = await Promise.all([
      prisma.trainingSyncBinding.findUnique({ where: { workspaceId: workspace.id } }),
      prisma.player.findFirst({ where: { id: input.localId, workspaceId: workspace.id } }),
      requestTrainingExercises<{ players: ImportedTrainingPlayer[] }>({ ...identity, action: "catalog" }, "Could not load players."),
    ]);
    if (!binding || binding.archived || binding.ssoSubject !== user.ssoSubject || !local || (local.trainingExercisesId && local.trainingExercisesId !== input.remoteId)) throw new Error("The player association is no longer available.");
    const remote = catalogue.players.find((p) => p.id === input.remoteId && p.team === binding.team);
    if (!remote || await prisma.player.findFirst({ where: { workspaceId: workspace.id, trainingExercisesId: remote.id, id: { not: local.id } } })) throw new Error("The Training Exercises player is already linked or unavailable.");
    const source: SharedPlayerFields = { name: remote.name, number: remote.number || "", position: remote.position || "", photo: remote.photo || "", active: !remote.archived };
    const live: SharedPlayerFields = { name: local.name, number: local.shirtNumber == null ? "" : String(local.shirtNumber), position: local.position || "", photo: local.photoDataUrl || "", active: local.active };
    const selected = input.choice === "live" ? live : source;
    if (input.choice === "live" && JSON.stringify(live) !== JSON.stringify(source)) await updateTrainingExercisesPlayers({ ...identity, updates: [{ id: remote.id, expected: source, value: live }], seasons: [] });
    const result = await prisma.player.updateMany({ where: { id: local.id, workspaceId: workspace.id, updatedAt: local.updatedAt, trainingExercisesId: local.trainingExercisesId }, data: { name: selected.name, shirtNumber: selected.number ? Number(selected.number) : null, position: selected.position || null, photoDataUrl: selected.photo || null, trainingExercisesId: remote.id, active: selected.active, trainingExercisesSnapshot: selected } });
    if (!result.count) throw new Error("The player changed. Reload and retry.");
    return Response.json({ ok: true });
  } catch (error) { return handleApiError(error); }
}
