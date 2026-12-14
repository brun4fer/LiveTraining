import { handleApiError, readJson } from "@/lib/api";
import { requireManagementWorkspace } from "@/lib/auth";
import { deleteTrainingItem } from "@/lib/training-deletion";

export async function POST(request: Request) {
  try {
    const { user, workspace } = await requireManagementWorkspace();
    if (!user.ssoSubject) throw new Error("Sign in through All-in-One before deleting items from both applications.");
    const deletion = await readJson<{ operationId: string; kind: "player" | "season" | "team"; id: string; deleteAssociated: boolean }>(request);
    await deleteTrainingItem(workspace.id, { username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject }, { ...deletion, origin: "live" });
    return Response.json({ ok: true });
  } catch (error) { return handleApiError(error); }
}
