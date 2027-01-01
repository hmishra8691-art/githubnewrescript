import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { mobileBlock, mobileIntent, uploadHealthOf } from "./mobileGuide.ts";

test("a request about phones or failing uploads is recognised, in English, Hinglish and Hindi; an ordinary one is not", () => {
  for (const s of ["Will this survey work on mobile?", "check the scale on iPhone and Android", "make it responsive for small screens", "image upload is not working", "uploads failed again today", "is it a CORS problem?", "मोबाइल पर स्केल ठीक नहीं दिख रहा", "image upload nahi ho raha, error aa raha hai", "इमेज अपलोड नहीं हो रही"]) assert.equal(mobileIntent(s), true, s);
  for (const s of ["Add a screener on age", "Translate the survey to Hindi", "Let respondents upload a photo of the receipt", "Upload question after Q3"]) assert.equal(mobileIntent(s), false, s);
});

test("upload health counts what the rows say and keeps the store's own words for what did not finish", () => {
  const h = uploadHealthOf([
    { status: "stored", error: null }, { status: "stored", error: null },
    { status: "failed", error: "the object was not found in storage — the bucket's CORS policy does not list https://studio.example.ai" },
    { status: "failed", error: "the object was not found in storage — the bucket's CORS policy does not list https://studio.example.ai" },
    { status: "pending", error: null },
  ], 14);
  assert.deepEqual([h.stored, h.failed, h.pending], [2, 2, 1]);
  assert.deepEqual(h.reasons, [{ reason: "the object was not found in storage — the bucket's CORS policy does not list https://studio.example.ai", count: 2 }]);
});

const def = SurveyDefinition.parse({
  meta: { id: "m", code: "M", title: "M", version: "1" },
  questions: [{ id: "q1", code: "Q1", variableName: "Q1", type: "nps", text: "How likely?", options: [], rows: [], columns: [], validation: [], required: false, skipLogic: [], settings: { readOnly: false, hidden: false, minValue: 1, maxValue: 10 } }],
  flow: [{ type: "page", id: "p", questionIds: ["q1"] }],
});

test("the block states the rules, this survey's findings and its upload record — and what may not be claimed", () => {
  const b = mobileBlock(def, { days: 14, stored: 28, failed: 15, pending: 0, reasons: [{ reason: "the object was not found in storage", count: 15 }] });
  assert.match(b, /one point per row, in the configured order/);
  assert.match(b, /INFO: Q1: a 10-point scale — on a phone it is drawn one point per row \(10 rows\)/);
  assert.match(b, /28 stored, 15 failed, 0 never finished/);
  assert.match(b, /15 × the store's recorded reason: "the object was not found in storage"/);
  assert.match(b, /Never say a problem is fixed, verified or tested on a phone/);
  assert.match(b, /you cannot change the platform's code or storage settings/);
});

test("with no upload record to read it says so; with nothing found it says that, not 'all good on mobile'", () => {
  const plain = SurveyDefinition.parse({ ...def, questions: [{ ...def.questions[0], type: "text", settings: { readOnly: false, hidden: false } }] });
  const b = mobileBlock(plain, null);
  assert.match(b, /nothing found: no question here is changed by the phone rules/);
  assert.match(b, /could not be read for this request — say so if asked; do not guess/);
  assert.doesNotMatch(b, /fully responsive|works on all devices/i);
});
