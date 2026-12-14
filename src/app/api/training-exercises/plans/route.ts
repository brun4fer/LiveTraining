import { handleApiError } from "@/lib/api";
import { requireManagementWorkspace } from "@/lib/auth";
import { getTrainingExercisesProject, listTrainingExercisesPlans } from "@/lib/training-exercises-import";

export async function GET(request: Request) {
  try {
    const { user, workspace } = await requireManagementWorkspace();
    if (!user.ssoSubject) throw new Error("Link this account to All-in-One before accessing Training Exercises projects.");
    const projectId = new URL(request.url).searchParams.get("projectId");
    if (projectId) {
      return Response.json(await getTrainingExercisesProject({ username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject ?? undefined, projectId }));
    }
    return Response.json(await listTrainingExercisesPlans({ username: user.username, workspaceName: workspace.name, ssoSubject: user.ssoSubject ?? undefined }));
  } catch (error) {
    return handleApiError(error);
  }
}
