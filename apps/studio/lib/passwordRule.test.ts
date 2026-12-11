import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { passwordTooShort, STAFF_PASSWORD_MIN, PASSWORD_LENGTH_MESSAGE } from "./passwordRule.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(join(here, "..", p), "utf8");

test("the rule: ten characters", () => {
  assert.equal(STAFF_PASSWORD_MIN, 10);
  assert.equal(passwordTooShort("123456789"), true);
  assert.equal(passwordTooShort("1234567890"), false);
  assert.match(PASSWORD_LENGTH_MESSAGE, /10 characters/);
});

test("every place a staff password is set reads the one rule, and none carries a length of its own", () => {
  for (const p of ["app/api/auth/signup/route.ts", "app/api/auth/password/route.ts", "app/api/profile/route.ts", "app/reset/page.tsx"]) {
    const src = read(p);
    assert.match(src, /passwordTooShort\(/, `${p} uses the rule`);
    assert.doesNotMatch(src, /\.length\s*(<|>=)\s*(8|10)\b/, `${p} has no length of its own`);
    assert.doesNotMatch(src, /at least 8 characters|under 8 characters/i, `${p} does not say 8`);
  }
});
