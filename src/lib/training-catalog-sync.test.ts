import assert from "node:assert/strict";
import test from "node:test";
import type { Player } from "@prisma/client";
import { planTrainingPlayerSync } from "./training-catalog-sync";

const base = { name: "Ana", number: "10", position: "Forward", photo: "", active: true };
const local = (patch: Partial<Player> = {}): Player => ({ id: "local1", name: "Ana", shirtNumber: 10, position: "Forward", photoDataUrl: null, active: true, workspaceId: "w", trainingExercisesId: "remote1", trainingExercisesSnapshot: base, createdAt: new Date(0), updatedAt: new Date(0), ...patch });
const remote = (patch: Record<string, unknown> = {}) => ({ id: "remote1", team: "A", name: "Ana", number: "10", position: "Forward", photo: "", ...patch });

test("copies new players in each direction without mixing teams", () => {
  assert.equal(planTrainingPlayerSync("A", [], [local({ trainingExercisesId: null })]).additions[0].id, "live-local1");
  const plan = planTrainingPlayerSync("A", [remote(), remote({ id: "other", team: "B" })], []);
  assert.deepEqual(plan.localCreates.map((item) => item.externalId), ["remote1"]);
});
test("detects which side changed and safely propagates availability", () => {
  assert.equal(planTrainingPlayerSync("A", [remote()], [local({ shirtNumber: 11 })]).remoteUpdates[0].value.number, "11");
  assert.equal(planTrainingPlayerSync("A", [remote({ number: "12" })], [local()]).localChanges[0].value.number, "12");
  assert.equal(planTrainingPlayerSync("A", [remote({ archived: true })], [local()]).localChanges[0].value.active, false);
});
test("refuses ambiguous names and concurrent changes", () => {
  assert.throws(() => planTrainingPlayerSync("A", [remote()], [local({ trainingExercisesId: null })]), /confirm the association/);
  assert.throws(() => planTrainingPlayerSync("A", [remote({ number: "12" })], [local({ shirtNumber: 11 })]), /conflicting changes/);
});
