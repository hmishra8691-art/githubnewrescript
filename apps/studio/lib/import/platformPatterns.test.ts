import assert from "node:assert/strict";
import { test } from "node:test";
import type { Lesson } from "@rescript/import";
import { contribute, memoryPatternStore, setSharing, voterHash } from "./platformPatterns.ts";

const settledLesson = (choice: string): Lesson => ({ key: "clarification:randomize_scope:qualtrics", kind: "clarification", choices: { [choice]: 3 }, seen: 3 });
const KEY = "test-key";

test("a workspace that has not switched sharing on contributes nothing", async () => {
  const store = memoryPatternStore();
  assert.equal(await contribute(store, "ws-1", [settledLesson("randomize:fix_special")], KEY), 0);
  assert.deepEqual(await store.tallies(), []);
});

test("three workspaces settle the same choice: the pattern can be approved, and the store never holds a workspace id", async () => {
  const store = memoryPatternStore();
  for (const ws of ["ws-1", "ws-2", "ws-3"]) { await store.setSharing(ws, true); assert.equal(await contribute(store, ws, [settledLesson("randomize:fix_special")], KEY), 1); }
  /* the same workspace again is still one workspace */
  await contribute(store, "ws-1", [settledLesson("randomize:fix_special")], KEY);
  const [t] = await store.tallies();
  assert.equal(t!.workspaces, 3); assert.deepEqual(t!.choices, { "randomize:fix_special": 3 }); assert.equal(t!.status, "candidate");
  assert.ok(!JSON.stringify(await store.tallies()).includes("ws-"));
  assert.match(voterHash("ws-1", KEY), /^[0-9a-f]{32}$/);
  assert.notEqual(voterHash("ws-1", KEY), voterHash("ws-2", KEY));
  assert.notEqual(voterHash("ws-1", KEY), voterHash("ws-1", "another-key"));
  assert.deepEqual(await store.decide(t!.key, "approve", "randomize:all", "admin", null), { ok: false, error: "that is not the choice the workspaces settled on" });
  assert.deepEqual(await store.decide(t!.key, "approve", "randomize:fix_special", "admin", null), { ok: true, status: "approved" });
  assert.equal((await store.tallies())[0]!.version, 1);
});

test("two workspaces are not enough; and without a server key nothing is cast", async () => {
  const store = memoryPatternStore();
  for (const ws of ["ws-1", "ws-2"]) { await store.setSharing(ws, true); await contribute(store, ws, [settledLesson("keep")], KEY); }
  const r = await store.decide("clarification:randomize_scope:qualtrics", "approve", "keep", "admin", null);
  assert.equal(r.ok, false);
  await store.setSharing("ws-9", true);
  assert.equal(await contribute(store, "ws-9", [settledLesson("keep")], null), 0);
  assert.equal(await contribute(store, null, [settledLesson("keep")], KEY), 0);
});

test("switching sharing off withdraws the workspace's votes; switching it on casts what it has already settled", async () => {
  const store = memoryPatternStore();
  const on = await setSharing(store, "ws-1", true, [settledLesson("keep")], KEY);
  assert.deepEqual(on, { sharing: true, votes: 1, withdrawn: 0 });
  assert.equal((await store.tallies())[0]!.workspaces, 1);
  const off = await setSharing(store, "ws-1", false, [], KEY);
  assert.deepEqual(off, { sharing: false, votes: 0, withdrawn: 1 });
  assert.equal((await store.tallies())[0]!.workspaces, 0);
  assert.equal(await store.sharing("ws-1"), false);
});
