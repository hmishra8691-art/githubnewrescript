import { test } from "node:test";
import assert from "node:assert/strict";
import { pretestRequest, simulationRequest, coverageRequest } from "./simulationRequest.ts";

/* A13: the sentences that ask for the cognitive pre-test, and the ones that do not */
test("pretestRequest reads a request for a pre-test and leaves simulations, coverage and deletions alone", () => {
  for (const s of ["Pre-test the questionnaire", "run a cognitive pretest on this survey", "check the respondent burden", "Is anything ambiguous?", "which questions are unclear", "read it as a respondent"]) assert.equal(pretestRequest(s), true, s);
  for (const s of ["Generate 100 test responses", "test every path", "delete the pre-test notes", "add a question about burden of disease costs"]) {
    assert.equal(pretestRequest(s), false, s);
  }
  assert.equal(coverageRequest("Pre-test the questionnaire"), false);
});

test("specialistRequest reads a request for the four reviewers, and not a plain review or a deletion", async () => {
  const { specialistRequest } = await import("./simulationRequest.ts");
  for (const s of ["Review it as the four specialists", "run a specialist review", "score my survey", "What would a methodologist say?", "review this with 4 reviewers"]) assert.equal(specialistRequest(s), true, s);
  for (const s of ["review my survey", "delete the specialist review", "score the open ends"]) assert.equal(specialistRequest(s), false, s);
});
