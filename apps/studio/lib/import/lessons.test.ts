import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SurveyDefinition } from "@rescript/schema";
import { advanceIntelligentImport, clarifications, readSource, type Decision } from "@rescript/import";
import { FakeDb } from "../../../../scripts/lib/fakeSupabase.mjs";
import { databaseLessonStore, hintsFor, learnFromApplied, learnFromEdits, lessonsFor, memoryLessonStore } from "./lessons.ts";
import type { ImportSession } from "./sessions.ts";

/* I11 — choices made on imports kept per workspace and used on the next import. */
const CORPUS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "packages", "import", "corpus");
const doc = async () => (await readSource(new Uint8Array(readFileSync(join(CORPUS, "brand-instructions.txt"))), "brand-spec.txt"));
const session = (over: Partial<ImportSession>): ImportSession => ({
  id: "s1", customerId: "cust-a", userId: "u1", surveyId: "sv1", into: "new", scope: "full", fileName: "brand-spec.txt", format: "text", platform: "document", fingerprint: "f", sizeBytes: 1,
  storageProvider: null, bucket: null, storageKey: null, sourceExpiresAt: new Date(Date.now() + 1e9).toISOString(), status: "applied",
  reportDigest: { title: null, ok: true, summary: [], questions: 1, review: 0, risks: { high: 0, medium: 0, low: 0 } } as never, canonical: null, decisions: [], reviewAccepted: [],
  priorDefinition: null, error: null, createdAt: new Date().toISOString(), appliedAt: new Date().toISOString(), rolledBackAt: null, ...over,
} as ImportSession);

test("applying an import teaches the general choices made on it, whichever flow made them; a workspace sees only its own", async () => {
  const read = await doc();
  const asks = clarifications(read.canonical!);
  const rnd = asks.find((a) => a.kind === "randomize_scope")!;
  const emb = asks.find((a) => a.kind === "embedded_source")!;
  assert.ok(rnd && emb, "the corpus document leaves both open");
  const store = memoryLessonStore();
  /* the classic review: a structured decision. The guided import: the position of the option chosen */
  const classic = session({ canonical: read.canonical, decisions: [{ ...rnd.recommended!.decision, id: rnd.id } as Decision] as never });
  const options = [...(emb.recommended ? [emb.recommended] : []), ...emb.alternatives];
  const guided = session({ id: "s2", canonical: read.canonical, decisions: [{ id: emb.id, type: "answer", choice: 0 }, { id: rnd.id, type: "answer", choice: 0 }, { id: asks.find((a) => a.kind === "missing_condition")!.id, type: "answer", own: "by hand" }] as never });
  const a = await learnFromApplied(store, classic, "u1");
  assert.equal(a.learned, 1);
  const b = await learnFromApplied(store, guided, "u1");
  assert.equal(b.learned, 2);
  const mine = (await lessonsFor(store, "cust-a")).lessons;
  const r = mine.find((l) => l.key === "clarification:randomize_scope:document")!;
  assert.equal(r.seen, 2);
  assert.equal(Object.values(r.choices)[0], 2);
  assert.equal(mine.find((l) => l.key === "clarification:embedded_source:document")!.seen, 1);
  assert.equal(options.length > 0, true);
  assert.deepEqual((await lessonsFor(store, "cust-b")).lessons, []);
  /* nothing kept without the model, and nothing fails */
  assert.equal((await learnFromApplied(store, session({ canonical: null }), "u1")).learned, 0);
});

test("on the next import the guided questions mark the usual answer without moving it", async () => {
  const read = await doc();
  const rnd = clarifications(read.canonical!).find((a) => a.kind === "randomize_scope")!;
  const store = memoryLessonStore();
  /* twice the same NON-recommended choice */
  const alt = rnd.alternatives[0]!;
  for (const id of ["s1", "s2"]) await learnFromApplied(store, session({ id, canonical: read.canonical, decisions: [{ ...alt.decision, id: rnd.id } as Decision] as never }), "u1");
  const { lessons } = await lessonsFor(store, "cust-a");
  const before = advanceIntelligentImport({ version: 1, detection: read.detection, canonical: read.canonical!, answers: [], scope: "full", surveyId: "p" });
  const after = advanceIntelligentImport({ version: 1, detection: read.detection, canonical: read.canonical!, answers: [], scope: "full", surveyId: "p", lessons });
  const ask = (run: typeof after) => run.clarifications.find((c) => c.id === rnd.id)!;
  assert.deepEqual(ask(after).options.map((o) => o.label), ask(before).options.map((o) => o.label), "the order is the same, so a stored position still means the same option");
  assert.deepEqual(ask(after).options.map((o) => o.usual ?? null), [null, { times: 2, of: 2 }, ...ask(after).options.slice(2).map(() => null)]);
  assert.ok(ask(before).options.every((o) => !o.usual));
  assert.equal(ask(after).options[0]!.recommended, true, "the importer's own suggestion is still the suggestion");
});

const def = (types: Record<string, string>) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "T", version: "1", schemaVersion: 1, status: "draft" },
  questions: Object.entries(types).map(([id, type]) => ({ id, code: id.toUpperCase(), variableName: id.toUpperCase(), type, text: `Question ${id}`, notes: "Imported from qualtrics QID1 (TE/SL)." })),
  flow: [{ type: "page", id: "p", questionIds: Object.keys(types) }, { type: "end", id: "e", status: "complete" }],
});

test("corrections made since an import are learned through the database function, and pointed out on a later import", async () => {
  const db = new FakeDb();
  Object.assign(db.tables, { import_lessons: [{ id: "x", customer_id: "cust-b", key: "type:qualtrics:TE/SL:open_text", kind: "type_change", choices: { kept: 9 }, seen: 9 }] });
  const store = databaseLessonStore(db as never);
  const s = session({ platform: "qualtrics", format: "qsf" });
  const first = await learnFromEdits(store, s, def({ q1: "open_text", q2: "open_text", q3: "open_text" }), def({ q1: "numeric", q2: "numeric", q3: "numeric" }), "u1");
  assert.ok(!("error" in first));
  assert.equal(first.changes.length, 3);
  assert.equal(first.learned, 1);
  const rows = db.tables.import_lessons as { customer_id: string; choices: Record<string, number>; seen: number }[];
  assert.deepEqual(rows.find((r) => r.customer_id === "cust-a")!.choices, { "to:numeric": 3 });
  assert.deepEqual(rows.find((r) => r.customer_id === "cust-b")!.choices, { kept: 9 }, "another workspace's row is not touched");
  /* a later import of the same kind of question */
  const known = await lessonsFor(store, "cust-a");
  const hints = hintsFor(def({ a1: "open_text", a2: "open_text" }), known.lessons, "qualtrics");
  assert.match(hints[0]!.sentence, /On earlier imports you changed 3 of 3 such questions to numeric: check A1, A2\./);
  assert.deepEqual(hintsFor(def({ a1: "open_text" }), (await lessonsFor(store, "cust-b")).lessons, "qualtrics"), [], "the other workspace has kept them, so it gets no hint");
  /* refusals */
  assert.ok("error" in await learnFromEdits(store, session({ into: "merge" }), def({ q1: "open_text" }), def({ q1: "numeric" }), "u1"));
  assert.ok("error" in await learnFromEdits(store, session({ status: "analyzed" }), def({ q1: "open_text" }), def({ q1: "numeric" }), "u1"));
});

test("without migration 0122 nothing is learned or offered, and nothing fails", async () => {
  const store = databaseLessonStore(new FakeDb() as never);
  const known = await lessonsFor(store, "cust-a");
  assert.equal(known.available, false);
  assert.match(known.note!, /0122_import_lessons\.sql, which is not applied yet/);
  assert.deepEqual(known.lessons, []);
  const r = await learnFromEdits(store, session({ platform: "qualtrics" }), def({ q1: "open_text" }), def({ q1: "numeric" }), "u1");
  assert.ok(!("error" in r));
  assert.equal(r.available, false);
  assert.equal(r.learned, 0);
  assert.equal(r.changes.length, 1, "the corrections are still reported");
});
