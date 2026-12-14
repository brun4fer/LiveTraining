import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { deleteTrainingItem } from "@/lib/training-deletion";

export async function POST(request: Request) {
  const secret = process.env.TRAINING_PLAN_SYNC_SECRET || "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!secret || Buffer.byteLength(secret) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const input = await request.json() as { ssoSubject?: string; deletion?: { operationId: string; kind: "player" | "season" | "team"; id: string; deleteAssociated: boolean } };
    if (!input.ssoSubject || !/^[0-9a-f-]{36}$/i.test(input.ssoSubject) || !input.deletion) return Response.json({ error: "Invalid request." }, { status: 400 });
    const user = await prisma.user.findUnique({ where: { ssoSubject: input.ssoSubject }, include: { workspace: true } });
    if (!user?.workspace) return Response.json({ error: "Sign in to Live Training through All-in-One and link your team first. Nothing was deleted." }, { status: 409 });
    await deleteTrainingItem(user.workspace.id, { username: user.username, workspaceName: user.workspace.name, ssoSubject: input.ssoSubject }, { ...input.deletion, origin: "source" });
    return Response.json({ ok: true });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Could not delete the item." }, { status: 409 }); }
}
