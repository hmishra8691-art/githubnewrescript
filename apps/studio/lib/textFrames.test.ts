import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCodeLines, formatCodeLines, parseItemLines, formatItemLines } from "./textFrames.ts";

test("code lines: code, label, words, net and flags; a blank code comes from the label; nets are declared; what cannot be read is said", () => {
  const r = parseCodeLines("PRICE | Price | price*, too expensive, cost* | money\n | Customer service | staff, support\nQUAL | Quality | quality | | not: poor quality; unless negated\n\nbad line\nPRICE | Again | x\nEMPTY | Empty |");
  assert.deepEqual(r.codes, [
    { code: "PRICE", label: "Price", any: ["price*", "too expensive", "cost*"], net: "MONEY" },
    { code: "CUSTOMER_SERVICE", label: "Customer service", any: ["staff", "support"] },
    { code: "QUAL", label: "Quality", any: ["quality"], not: ["poor quality"], unlessNegated: true },
  ]);
  assert.deepEqual(r.nets, [{ code: "MONEY", label: "Money" }]);
  assert.deepEqual(r.problems, ["Line 5 (BAD_LINE): no words to look for.", "Line 6: the code PRICE is already used.", "Line 7 (EMPTY): no words to look for."]);
  assert.deepEqual(parseCodeLines(formatCodeLines({ codes: r.codes })).codes, r.codes, "what is shown reads back to the same frame");
  assert.equal(parseCodeLines("7up | Seven | 7up").codes[0]!.code, "C_7UP", "a code starts with a letter");
});

test("item lines: a name, code | name, name | spellings, code | name | spellings", () => {
  const r = parseItemLines("Pepsi\nCOKE | Coca-Cola | coke, coca cola\nDr Pepper | dr pepper, doctor pepper\nFAN | Fanta\nPepsi");
  assert.deepEqual(r.items, [{ code: "PEPSI", label: "Pepsi" }, { code: "COKE", label: "Coca-Cola", aliases: ["coke", "coca cola"] }, { code: "DR_PEPPER", label: "Dr Pepper", aliases: ["dr pepper", "doctor pepper"] }, { code: "FAN", label: "Fanta" }]);
  assert.deepEqual(r.problems, ["Line 5: PEPSI is already on the list."]);
  assert.deepEqual(parseItemLines(formatItemLines({ items: r.items })).items, r.items);
});
