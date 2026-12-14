import assert from "node:assert/strict";
import test from "node:test";
import { comparePlayerChanges, type SharedPlayerFields } from "./training-player-sync";
const base: SharedPlayerFields = { name: "Ana", number: "10", position: "Forward", photo: "", active: true };
test("sync detects which side edited the player", () => {
  const edited = { ...base, number: "11" };
  assert.equal(comparePlayerChanges(base, edited, base).kind, "to-exercises");
  assert.equal(comparePlayerChanges(base, base, edited).kind, "to-live");
  assert.equal(comparePlayerChanges(base, edited, edited).kind, "unchanged");
});
test("sync refuses ambiguous and simultaneous conflicting edits", () => {
  assert.equal(comparePlayerChanges(null, base, { ...base, name: "Joana" }).kind, "conflict");
  assert.equal(comparePlayerChanges(base, { ...base, number: "11" }, { ...base, number: "12" }).kind, "conflict");
});
