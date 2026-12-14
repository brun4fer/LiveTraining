ALTER TABLE "Player" ADD COLUMN "photoDataUrl" TEXT, ADD COLUMN "trainingExercisesId" TEXT;
CREATE UNIQUE INDEX "Player_workspaceId_trainingExercisesId_key" ON "Player"("workspaceId", "trainingExercisesId");
