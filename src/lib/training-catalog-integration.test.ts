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
    seasons: [{ id: "season1", name: "2026/27", updatedAt: new Date(2000) }],
    players: [{ id: "l1", workspaceId: "w", name: "Ana", shirtNumber: 11, position: "Forward", photoDataUrl: null, active: true, trainingExercisesId: "r1", trainingExercisesSnapshot: initial, createdAt: new Date(0), updatedAt: new Date(0) } as Player],
    remote: { seasons: ["2025/26"], archivedSeasons: [] as string[], teams: ["Club"], players: [{ id: "r1", team: "Club", name: "Ana", number: "10", position: "Forward", photo: "" }] },
    deletions: [] as Array<{ sourceId: string; updatedAt: Date }>,
    calls: 0,
  };
  const db = {
    trainingSyncBinding: { findUnique: async () => state.binding, update: async ({ data }: { data: { seasonSnapshot: typeof binding.seasonSnapshot } }) => { state.binding.seasonSnapshot = data.seasonSnapshot; } },
    player: { findMany: async () => state.players, updateMany: async ({ where, data }: { where: { id: string; updatedAt: Date }; data: Partial<Player> }) => { const player = state.players.find((p) => p.id === where.id && p.updatedAt.getTime() === where.updatedAt.getTime()); if (!player) return { count: 0 }; Object.assign(player, data); return { count: 1 }; }, create: async ({ data }: { data: Player }) => { state.players.push(data); return data; } },
    season: { findMany: async () => state.seasons, upsert: async ({ create }: { create: { name: string } }) => { if (!state.seasons.some((s) => s.name === create.name)) state.seasons.push({ id: `s${state.seasons.length}`, name: create.name, updatedAt: new Date() }); } },
    trainingDeletionOperation: { findMany: async () => state.deletions },
    $transaction: async (fn: (tx: unknown) => Promise<void>) => fn(db),
  };
  const request = async () => structuredClone(state.remote);
  const update = async (input: { updates: Array<{ id: string; value: typeof initial }>; seasons: string[]; seasonRenames?: Array<{ from: string; to: string }>; restoreSeasons?: string[] }) => { state.calls++; for (const change of input.updates) { const player = state.remote.players.find((p) => p.id === change.id)!; Object.assign(player, change.value); } state.remote.seasons = input.seasons; state.remote.archivedSeasons = state.remote.archivedSeasons.filter((name) => !input.restoreSeasons?.includes(name)); return { ok: true, seasons: input.seasons }; };
  return { state, dependencies: { db, request, update } as unknown as NonNullable<Parameters<typeof synchronizeTrainingCatalog>[2]> };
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
test("copies a new Training Exercises season to Live Training", async () => {
  const { state, dependencies } = makeHarness();
  state.binding.seasonSnapshot = {} as typeof state.binding.seasonSnapshot;
  state.seasons = [];
  state.remote.seasons = ["2027/28"];
  await synchronizeTrainingCatalog("w", identity, dependencies);
  assert.deepEqual(state.seasons.map((season) => season.name), ["2027/28"]);
});
test("restores a season deliberately recreated in Live Training after deletion", async () => {
  const { state, dependencies } = makeHarness();
  state.binding.seasonSnapshot = {} as typeof state.binding.seasonSnapshot;
  state.seasons = [{ id: "new-season", name: "28/29", updatedAt: new Date(2000) }];
  state.remote.seasons = [];
  state.remote.archivedSeasons = ["28/29"];
  state.deletions = [{ sourceId: "28/29", updatedAt: new Date(1000) }];
  await synchronizeTrainingCatalog("w", identity, dependencies);
  assert.deepEqual(state.remote.seasons, ["28/29"]);
  assert.deepEqual(state.remote.archivedSeasons, []);
});
test("does not resurrect stale data after a season was deleted", async () => {
  const { state, dependencies } = makeHarness();
  state.binding.seasonSnapshot = {} as typeof state.binding.seasonSnapshot;
  state.seasons = [{ id: "stale", name: "28/29", updatedAt: new Date(1000) }];
  state.remote.seasons = [];
  state.remote.archivedSeasons = ["28/29"];
  state.deletions = [{ sourceId: "28/29", updatedAt: new Date(2000) }];
  await assert.rejects(() => synchronizeTrainingCatalog("w", identity, dependencies), /Recreate it explicitly/);
  assert.equal(state.calls, 0);
});
test("does not mark seasons synchronized when the other application does not confirm them", async () => {
  const { state, dependencies } = makeHarness();
  dependencies.update = async () => ({ ok: true });
  await assert.rejects(() => synchronizeTrainingCatalog("w", identity, dependencies), /did not confirm every season/);
  assert.equal(state.binding.seasonSnapshot.season1, "2025/26");
});
