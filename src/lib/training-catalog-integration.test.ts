import assert from "node:assert/strict";
import test from "node:test";
import type { Player } from "@prisma/client";
import { synchronizeTrainingCatalog } from "./training-catalog-sync";

const identity = { username: "ana", workspaceName: "Club", ssoSubject: "b74c8888-6ab1-4ae3-8ef9-dc946c951bd1" };
const initial = { name: "Ana", number: "10", position: "Forward", photo: "", active: true };
function makeHarness() {
  const binding = { workspaceId: "w", ssoSubject: identity.ssoSubject, team: "Club", seasonSnapshot: { season1: "2025/26" } };
  const state = {
    binding,
    seasons: [{ id: "season1", name: "2026/27" }],
    players: [{ id: "l1", workspaceId: "w", name: "Ana", shirtNumber: 11, position: "Forward", photoDataUrl: null, active: true, trainingExercisesId: "r1", trainingExercisesSnapshot: initial, createdAt: new Date(0), updatedAt: new Date(0) } as Player],
    remote: { seasons: ["2025/26"], teams: ["Club"], players: [{ id: "r1", team: "Club", name: "Ana", number: "10", position: "Forward", photo: "" }] },
    calls: 0,
  };
  const db = {
    trainingSyncBinding: { findUnique: async () => state.binding, update: async ({ data }: { data: { seasonSnapshot: typeof binding.seasonSnapshot } }) => { state.binding.seasonSnapshot = data.seasonSnapshot; } },
    player: { findMany: async () => state.players, updateMany: async ({ where, data }: { where: { id: string; updatedAt: Date }; data: Partial<Player> }) => { const player = state.players.find((p) => p.id === where.id && p.updatedAt.getTime() === where.updatedAt.getTime()); if (!player) return { count: 0 }; Object.assign(player, data); return { count: 1 }; }, create: async ({ data }: { data: Player }) => { state.players.push(data); return data; } },
    season: { findMany: async () => state.seasons, upsert: async ({ create }: { create: { name: string } }) => { if (!state.seasons.some((s) => s.name === create.name)) state.seasons.push({ id: `s${state.seasons.length}`, name: create.name }); } },
    $transaction: async (fn: (tx: unknown) => Promise<void>) => fn(db),
  };
  const request = async () => structuredClone(state.remote);
  const update = async (input: { updates: Array<{ id: string; value: typeof initial }>; seasons: string[]; seasonRenames?: Array<{ from: string; to: string }> }) => { state.calls++; for (const change of input.updates) { const player = state.remote.players.find((p) => p.id === change.id)!; Object.assign(player, change.value); } state.remote.seasons = input.seasons; assert.deepEqual(input.seasonRenames, [{ from: "2025/26", to: "2026/27" }]); return { ok: true }; };
  return { state, dependencies: { db, request, update } as unknown as Parameters<typeof synchronizeTrainingCatalog>[2] };
}

test("reconciles player changes and season renames with a saved baseline", async () => {
  const { state, dependencies } = makeHarness();
  await synchronizeTrainingCatalog("w", identity, dependencies);
  assert.equal(state.remote.players[0].number, "11");
  assert.deepEqual(state.remote.seasons, ["2026/27"]);
  assert.equal((state.players[0].trainingExercisesSnapshot as typeof initial).number, "11");
  assert.equal(state.binding.seasonSnapshot.season1, "2026/27");
});
test("does not write either side when both versions conflict", async () => {
  const { state, dependencies } = makeHarness();
  state.remote.players[0].number = "12";
  await assert.rejects(() => synchronizeTrainingCatalog("w", identity, dependencies), /conflicting changes/);
  assert.equal(state.calls, 0);
  assert.equal(state.players[0].shirtNumber, 11);
});
