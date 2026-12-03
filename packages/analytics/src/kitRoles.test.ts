import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { STARTER_KITS, installKit } from "@rescript/engine";
import { variableMetadata } from "./dataset.js";

/** P9: a custom component from a kit is analysed as what it declared; one without a kit stays "complex". */
test("a kit's columns get ordinary roles: numeric, categorical, one per record field", () => {
  const ids = ["star-rating", "thumbs", "before-after"];
  const def = SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "Kits", version: "1" },
    questions: [...ids.map((_, i) => ({ id: `c${i}`, code: `C${i}`, variableName: `C${i}`, type: "custom_component", text: `Kit ${i}` })), { id: "c9", code: "C9", variableName: "C9", type: "custom_component", text: "Plain" }],
    flow: [{ type: "page", id: "p", questionIds: ["c0", "c1", "c2", "c9"] }, { type: "end", id: "e", status: "complete" }],
  });
  ids.forEach((id, i) => { const r = installKit(def.questions[i]!, STARTER_KITS.find((k) => k.id === id)!); assert.ok(r.ok); def.questions[i] = r.question; });
  const roles = Object.fromEntries(variableMetadata(def).filter((m) => /^C\d/.test(m.name)).map((m) => [m.name, m.role]));
  assert.deepEqual(roles, { C0: "numeric", C1: "categorical", C2_before: "numeric", C2_after: "numeric", C9: "complex" });
});
