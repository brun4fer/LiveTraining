import assert from "node:assert/strict";
import test from "node:test";
import { decodeSsoFlow, encodeSsoFlow, safeNextPath, validCentralIdentity } from "./sso";
test("SSO flow preserves state and rejects invalid verifiers and external return paths", () => {
  const flow = { state: "a".repeat(32), verifier: "b".repeat(43), next: "/training" };
  assert.deepEqual(decodeSsoFlow(encodeSsoFlow(flow)), flow);
  assert.equal(decodeSsoFlow(encodeSsoFlow({ ...flow, verifier: "short" })), null);
  assert.equal(safeNextPath("//other.example/path"), "/");
});
test("SSO identity requires a stable portal subject", () => {
  const identity = { sub: "b74c8888-6ab1-4ae3-8ef9-dc946c951bd1", username: "paulo", workspaceId: 1, workspaceName: "Club", workspaceSlug: "club" };
  assert.equal(validCentralIdentity(identity), true);
  assert.equal(validCentralIdentity({ ...identity, sub: "paulo" }), false);
});
