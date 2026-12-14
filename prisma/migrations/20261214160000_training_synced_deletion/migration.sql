ALTER TABLE "Season" ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TrainingSyncBinding" ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "TrainingDeletionOperation" (
  "id" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "ssoSubject" TEXT NOT NULL,
  "kind" TEXT NOT NULL, "sourceId" TEXT NOT NULL, "localId" TEXT, "team" TEXT, "remotePlayerIds" JSONB,
  "deleteAssociated" BOOLEAN NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TrainingDeletionOperation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TrainingDeletionOperation_workspaceId_status_idx" ON "TrainingDeletionOperation"("workspaceId", "status");
CREATE UNIQUE INDEX "TrainingDeletionOperation_one_pending_per_workspace" ON "TrainingDeletionOperation"("workspaceId") WHERE "status" = 'pending';
