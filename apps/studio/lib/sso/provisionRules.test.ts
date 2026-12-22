import assert from "node:assert/strict";
import { test } from "node:test";
import { displayNameFor, isNewAccountRole, NEW_ACCOUNT_ROLE_LABEL, NEW_ACCOUNT_ROLES, workspaceRoleFor } from "./provisionRules.ts";

test("a new account's role is the workspace's choice; anything unrecognised is the smallest useful one", () => {
  assert.equal(workspaceRoleFor("viewer"), "viewer");
  assert.equal(workspaceRoleFor("none"), "none");
  assert.equal(workspaceRoleFor("editor"), "editor");
  assert.equal(workspaceRoleFor("baseline"), null, "\"like everyone else\" is stored as no role of their own");
  for (const odd of [undefined, null, "", "owner", "platform_admin", "Viewer", 3]) assert.equal(workspaceRoleFor(odd), "viewer", String(odd));
  assert.equal(isNewAccountRole("owner"), false);
  for (const r of NEW_ACCOUNT_ROLES) assert.ok(NEW_ACCOUNT_ROLE_LABEL[r].length > 10, r);
});

test("a new account is named as the provider names the person, or from the address when it does not", () => {
  assert.equal(displayNameFor("  Nina   Newhire ", "nina@acme.example"), "Nina Newhire");
  assert.equal(displayNameFor(null, "nina.newhire@acme.example"), "Nina Newhire");
  assert.equal(displayNameFor("", "n_newhire+test42@acme.example"), "N Newhire Test");
  assert.equal(displayNameFor(undefined, "42@acme.example"), "42");
  assert.equal(displayNameFor("<b>Eve</b>\n", "eve@acme.example"), "b Eve /b", "markup in a provider's name is not kept as markup");
  assert.equal(displayNameFor("x".repeat(500), "x@acme.example").length, 120);
});
