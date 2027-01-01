import { test } from "node:test";
import assert from "node:assert/strict";
import { scaleFits, scalePointText } from "../src/lib/scaleLayout.ts";

test("a scale is horizontal only when every point fits on one line", () => {
  assert.equal(scaleFits(522, 340), false, "0–10 at 42px with 6px gaps on a 390px phone");
  assert.equal(scaleFits(234, 340), true, "a five-point scale on the same phone");
  assert.equal(scaleFits(522, 522), true);
  assert.equal(scaleFits(522, 521), false);
  assert.equal(scaleFits(0, 300), true, "nothing measured yet: the default stands");
  assert.equal(scaleFits(300, 0), true);
});

test("a point's text is its own label, else the end label at an end, else nothing — never an invented one", () => {
  const range = { min: 1, max: 10 };
  const labels = { left: "Not at all likely", right: "Extremely likely", points: { "1": "Not at all", "5": "Somewhat likely", "10": " " } };
  assert.equal(scalePointText(1, range, labels), "Not at all", "a point's own label wins over the end label");
  assert.equal(scalePointText(5, range, labels), "Somewhat likely");
  assert.equal(scalePointText(10, range, labels), "Extremely likely", "a blank own label falls back to the end label");
  assert.equal(scalePointText(4, range, labels), "");
  assert.equal(scalePointText(0, { min: 0, max: 10 }, { left: "Low", right: "High" }), "Low");
  assert.equal(scalePointText(10, { min: 0, max: 10 }, {}), "");
});
