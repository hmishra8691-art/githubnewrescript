/**
 * IMPORT, PHASE 3, OVER HTTP — the real routes, no browser. Studio on :3000 with AI_API_URL=fake: and no database
 * (the sandbox's in-memory stores).   node scripts/import-phase3-http.mjs
 *
 *   I11  two imports of the same brief, each answered "how to shuffle" with the second option and applied;
 *        the third import's guided question marks that option as the usual answer, in place
 *   I9   an imported screener's session gives its regression tests; a session that is not the sandbox's needs sign-in
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const file = readFileSync(new URL("../packages/import/corpus/brand-instructions.txt", import.meta.url));
const run = async () => {
  const fd = new FormData();
  fd.set("file", new Blob([file], { type: "text/plain" }), "brand-spec.txt"); fd.set("surveyId", "sandbox"); fd.set("phase", "run"); fd.set("into", "new"); fd.set("scope", "full");
  const r = await fetch(`${STUDIO}/api/import/analyze`, { method: "POST", body: fd });
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
};
const post = async (path, body) => { const r = await fetch(`${STUDIO}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const shuffle = (d) => d.intelligence.clarifications.find((c) => /shuffl|random/i.test(`${c.found} ${c.why} ${c.options.map((o) => o.label).join(" ")}`) && c.about === "logic" && c.options.length >= 2);

const first = await run();
assert.ok(first.session?.id, "the import is recorded in a session");
assert.equal(first.learned.lessons, 0, "a workspace that has imported nothing knows nothing");
const ask = shuffle(first);
assert.ok(ask, "the brief leaves the shuffling open");
assert.ok(ask.options.every((o) => !o.usual));
console.log("  ok   the first import knows nothing and marks nothing");

for (const d of [first, await run()]) {
  const a = shuffle(d);
  const answered = await post(`/api/import/sessions/${d.session.id}/intelligent`, { answers: [{ id: a.id, choice: 1 }] });
  assert.equal(answered.status, 200, JSON.stringify(answered.body).slice(0, 300));
  const applied = await post(`/api/import/sessions/${d.session.id}`, { action: "applied" });
  assert.equal(applied.status, 200, JSON.stringify(applied.body).slice(0, 300));
  assert.ok(applied.body.learned.learned >= 1, JSON.stringify(applied.body.learned));
}
console.log("  ok   two imports answered the same way and applied: each apply adds to the tallies");

const third = await run();
assert.ok(third.learned.lessons >= 1);
const now = shuffle(third);
assert.deepEqual(now.options.map((o) => o.label), ask.options.map((o) => o.label), "the options are in the same order");
assert.deepEqual(now.options[1].usual, { times: 2, of: 2 });
assert.ok(now.options.filter((o) => o.usual).length === 1 && now.options[0].recommended);
console.log("  ok   the third import marks the second option as the usual answer (2 of 2), in place");

const again = await post(`/api/import/sessions/${first.session.id}`, { action: "applied" });
assert.equal(again.status, 409, "an import already applied cannot be applied, or counted, twice");
console.log("  ok   applying the same import again is refused, so it is not counted twice");

/* ---- I9: the tests route on a real session */
const qsf = readFileSync(new URL("../packages/import/corpus/qsf/02-screener-logic-quotas.qsf", import.meta.url));
const fd = new FormData();
fd.set("file", new Blob([qsf]), "screener.qsf"); fd.set("surveyId", "sandbox"); fd.set("phase", "run"); fd.set("into", "new"); fd.set("scope", "full");
const imp = await (await fetch(`${STUDIO}/api/import/analyze`, { method: "POST", body: fd })).json();
const tests = await post(`/api/import/sessions/${imp.session.id}/tests`, {});
assert.equal(tests.status, 200, JSON.stringify(tests.body).slice(0, 300));
assert.ok(tests.body.cases.length >= 3 && tests.body.cases.length === tests.body.summary.generated);
assert.ok(tests.body.cases.every((c) => /^Import: /.test(c.name) && Object.keys(c.expectations).length && c.input.answers));
const known = new Set(imp.definition.questions.map((q) => q.id));
assert.ok(tests.body.cases.every((c) => Object.keys(c.input.answers).every((id) => known.has(id))), "the tests answer the questions of the survey the import returned");
assert.equal((await post("/api/import/sessions/no-such-session/tests", {})).status, 401, "a session that is not the sandbox's needs a signed-in user");
console.log(`  ok   I9: the session of an imported screener gives ${tests.body.cases.length} regression tests about the survey the import returned`);
console.log("\n5 passed");
