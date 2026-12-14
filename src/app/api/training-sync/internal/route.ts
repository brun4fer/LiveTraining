import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { synchronizeTrainingCatalog } from "@/lib/training-catalog-sync";

export async function POST(request: Request) {
  const secret = process.env.TRAINING_PLAN_SYNC_SECRET || "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!secret || Buffer.byteLength(secret) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const input = await request.json() as { ssoSubject?: string };
  if (!input.ssoSubject || !/^[0-9a-f-]{36}$/i.test(input.ssoSubject)) return Response.json({ error: "Invalid identity." }, { status: 400 });
  try {
    const user = await prisma.user.findUnique({ where: { ssoSubject: input.ssoSubject }, include: { workspace: true } });
    if (!user?.workspace) return Response.json({ status: "unlinked" });
    return Response.json(await synchronizeTrainingCatalog(user.workspace.id, { username: user.username, workspaceName: user.workspace.name, ssoSubject: input.ssoSubject }));
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Could not synchronize." }, { status: 409 }); }
}
