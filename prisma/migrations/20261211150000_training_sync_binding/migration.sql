CREATE TABLE "TrainingSyncBinding" ("workspaceId" TEXT NOT NULL, "ssoSubject" TEXT NOT NULL, "team" TEXT NOT NULL, "seasonSnapshot" JSONB, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "TrainingSyncBinding_pkey" PRIMARY KEY ("workspaceId"));
CREATE INDEX "TrainingSyncBinding_ssoSubject_idx" ON "TrainingSyncBinding"("ssoSubject");
