import test from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type ExitRule } from "@rescript/schema";
import { createResponseState } from "./state.js";
import { advance, start, setAnswer } from "./flow.js";
import { addVendor, pasteVendorLinks, previewVendorLink, removeVendor, renameVendorKey, updateVendor, vendorTestTable } from "./vendorEdit.js";
import { checkExitRules } from "./exitRules.js";
import { checkVendors, vendorLinkQuery } from "./vendorSetup.js";

/*
 * VENDORS SET UP BY HAND (2026-12-27), tested the way they are used: a vendor is added, its links typed, and then
 * respondents are walked through the real flow engine with that vendor's identifier on their link.
 */
const rule = (ref: string, operator: string, value: unknown, kind = "embedded") => ({ type: "rule", source: { kind, ref }, operator, value });
function study() {
  return SurveyDefinition.parse({
    meta: { id: "s", code: "S1", title: "Study", version: "1.0", schemaVersion: 1, status: "draft" },
    questions: [{ id: "q1", code: "Q1", type: "single_select", text: "Age?", variableName: "Q1", options: [{ code: 1, label: "Under 18" }, { code: 2, label: "18+" }],
      skipLogic: [{ id: "sk1", when: rule("q1", "eq", 1, "question"), target: { kind: "terminate", status: "screened" } }] }],
    quotas: [{ id: "qa", name: "Adults", mode: "hard", cells: [{ id: "c1", label: "18+", when: rule("q1", "eq", 2, "question"), limit: 1, limitType: "count" }], onFull: { kind: "terminate" }, countStatus: ["complete"] }],
    flow: [{ type: "page", id: "p1", questionIds: ["q1"] }, { type: "quota_check", id: "qc", quotaIds: ["qa"], onFull: { kind: "terminate" } }, { type: "end", id: "e1", status: "complete" }],
  });
}
function journey(def: SurveyDefinition, embedded: Record<string, string>, answer: number, full = false) {
  const d = SurveyDefinition.parse(JSON.parse(JSON.stringify(def)));
  const counts: Record<string, Record<string, number>> = full ? { qa: { c1: 1 } } : {};
  const state = createResponseState(d, { embedded });
  start(d, state, counts); setAnswer(d, state, "q1", answer);
  const r = advance(d, state, counts);
  return `${r.endStatus}: ${r.redirectUrl ?? "(no redirect)"}`;
}
const ok = (r: { ok: boolean; error?: string }) => assert.equal(r.ok, true, (r as { error?: string }).error);
const why = (r: { ok: boolean; error?: string }) => (r.ok ? "ok" : r.error!);
/** three vendors, three different shapes of link */
function three() {
  const def = study();
  ok(addVendor(def, "Acme Panels")); ok(addVendor(def, "Bravo")); ok(addVendor(def, "Cedar Research"));
  ok(updateVendor(def, "acme-panels", { idParam: "rid", redirects: { complete: "https://acme.example/end?status=1&rid={{pid}}", screenout: "https://acme.example/end?status=2&rid={{pid}}", quota_full: "https://acme.example/end?status=3&rid={{pid}}", terminate: "https://acme.example/end?status=4&rid={{pid}}" } }));
  ok(updateVendor(def, "bravo", { idParam: "uid", params: ["proj"], redirects: { complete: "https://bravo.example/r/{{proj}}/success/{{pid}}", screenout: "https://bravo.example/r/{{proj}}/term/{{pid}}", quota_full: "https://bravo.example/r/{{proj}}/oq/{{pid}}" } }));
  ok(updateVendor(def, "cedar-research", { redirects: { complete: "https://hub.example/back?vendor_id={{vendor}}&resp={{pid}}&result={{outcome}}" } }));
  return def;
}

test("a vendor is added with a name; its identifier is made from the name, is unique, and its link values are captured", () => {
  const def = study();
  const a = addVendor(def, "Acme Panels"), b = addVendor(def, "Acme Panels"), c = addVendor(def, "  ");
  assert.deepEqual([a, b, c], [{ ok: true, key: "acme-panels" }, { ok: true, key: "acme-panels-2" }, { ok: true, key: "vendor-3" }]);
  assert.deepEqual(def.panels!.map((p) => [p.label, p.key, p.idParam, p.requireId, p.redirects]), [["Acme Panels", "acme-panels", "pid", false, {}], ["Acme Panels", "acme-panels-2", "pid", false, {}], ["Vendor 3", "vendor-3", "pid", false, {}]]);
  assert.deepEqual((def.flow[0] as { type: string; fields: { name: string; source: string }[] }).fields, [{ name: "rp", source: "url" }, { name: "pid", source: "url" }], "the identifier and the respondent id are captured from the link");
  assert.equal(vendorLinkQuery(def.panels![0]), "rp=acme-panels&pid=[PID]", "what the vendor adds to the survey link");
  assert.equal(journey(def, { rp: "acme-panels", pid: "A1" }, 2), "complete: (no redirect)", "no links yet: its respondents leave as everyone does");
});

test("three vendors, three different link shapes: each one's respondents leave by its own links, with their own id", () => {
  const def = three();
  assert.equal(journey(def, { rp: "acme-panels", rid: "A-1" }, 2), "complete: https://acme.example/end?status=1&rid=A-1");
  assert.equal(journey(def, { rp: "acme-panels", rid: "A-2" }, 1), "screened: https://acme.example/end?status=2&rid=A-2");
  assert.equal(journey(def, { rp: "acme-panels", rid: "A-3" }, 2, true), "quota_full: https://acme.example/end?status=3&rid=A-3");
  assert.equal(journey(def, { rp: "bravo", uid: "B-1", proj: "771" }, 2), "complete: https://bravo.example/r/771/success/B-1", "values in the path, and an extra value carried through");
  assert.equal(journey(def, { rp: "bravo", uid: "B-2", proj: "771" }, 2, true), "quota_full: https://bravo.example/r/771/oq/B-2");
  assert.equal(journey(def, { rp: "cedar-research", pid: "C-1" }, 2), "complete: https://hub.example/back?vendor_id=cedar-research&resp=C-1&result=complete", "the vendor's own identifier passed as a value");
  assert.equal(journey(def, { rp: "cedar-research", pid: "C-2" }, 1), "screened: (no redirect)", "a vendor with no link for a way of leaving: never another vendor's link");
  const c = checkVendors(def);
  assert.equal(c.checks.find((x) => x.id === "codes")!.ok, true);
  assert.equal(c.checks.find((x) => x.id === "fields")!.ok, true, "every value the links need is captured");
});

test("values are encoded into the link; a missing id leaves it empty, never broken; an identifier nobody has is nobody's respondent", () => {
  const def = three();
  /* a value from the link is first cleaned of characters no id carries (spaces, &, /, accents: the existing entry rule), and what is left is URL-encoded */
  assert.equal(journey(def, { rp: "acme-panels", rid: "a b&c=d/é" }, 2), "complete: https://acme.example/end?status=1&rid=abc%3Dd");
  assert.equal(journey(def, { rp: "bravo", uid: "x/y", proj: "7 7&z" }, 2), "complete: https://bravo.example/r/77z/success/xy", "nothing from the link can add a path segment or a parameter to the vendor's address");
  assert.equal(journey(def, { rp: "acme-panels", rid: "A-1_x.y~z" }, 2), "complete: https://acme.example/end?status=1&rid=A-1_x.y~z");
  assert.equal(journey(def, { rp: "acme-panels" }, 2), "complete: https://acme.example/end?status=1&rid=", "the vendor is known, the respondent's id was not on the link");
  assert.equal(journey(def, { rp: "zzz", rid: "A-1" }, 2), "complete: https://acme.example/end?status=1&rid=A-1", "an unknown identifier but Acme's own id parameter: still Acme's respondent (the existing rule)");
  assert.equal(journey(def, { rp: "zzz" }, 2), "complete: (no redirect)", "an identifier no vendor has and nothing else: the fallback");
  assert.equal(journey(def, {}, 2), "complete: (no redirect)");
  assert.equal(journey(def, { rp: "ACME-PANELS", rid: "A-9" }, 2), "complete: https://acme.example/end?status=1&rid=A-9", "the identifier is matched without regard to case");
});

test("one dynamic rule for every vendor: the identifier and the respondent's id are piped into one address", () => {
  const def = three();
  def.exitRules = [{ id: "r1", name: "Every vendor completes via the hub", enabled: true, outcomes: ["complete"], quotaIds: [], when: rule("rp", "in", ["acme-panels", "bravo", "cedar-research"]) as never, url: "https://hub.example/done?vendor_id={{ed.rp}}&src={{ed.proj}}" }] as ExitRule[];
  assert.equal(journey(def, { rp: "acme-panels", rid: "A-1" }, 2), "complete: https://hub.example/done?vendor_id=acme-panels&src=");
  assert.equal(journey(def, { rp: "bravo", uid: "B-1", proj: "77 1" }, 2), "complete: https://hub.example/done?vendor_id=bravo&src=77%201", "piped values are encoded");
  assert.equal(journey(def, { rp: "bravo", uid: "B-1", proj: "771" }, 1), "screened: https://bravo.example/r/771/term/B-1", "the rule is for completes: a screen-out still uses Bravo's own link");
  assert.equal(journey(def, { rp: "zzz" }, 2), "complete: (no redirect)");
  assert.deepEqual(checkExitRules(def), []);
});

test("changing a vendor: what is not usable is refused in words and nothing is changed", () => {
  const def = three();
  const before = JSON.stringify(def.panels);
  assert.match(why(updateVendor(def, "nope", { label: "x" })), /no longer on this study/);
  assert.match(why(updateVendor(def, "bravo", { label: "  " })), /needs a name/);
  assert.match(why(updateVendor(def, "bravo", { idParam: "my id" })), /letters, digits and _/);
  assert.match(why(updateVendor(def, "bravo", { idParam: "rp" })), /cannot also carry the respondent's id/);
  assert.match(why(updateVendor(def, "bravo", { params: ["ok", "pid"] })), /“pid” cannot be used as a value to carry/);
  assert.match(why(updateVendor(def, "bravo", { params: ["has space"] })), /cannot be used/);
  assert.equal(JSON.stringify(def.panels), before);
  ok(updateVendor(def, "bravo", { label: "Bravo Sample", params: ["proj", "wave", "proj"], redirects: { terminate: " https://bravo.example/q/{{pid}}?w={{wave}} ", quota_full: "" } }));
  const b = def.panels!.find((p) => p.key === "bravo")!;
  assert.deepEqual([b.label, b.params, b.redirects.terminate, "quota_full" in b.redirects], ["Bravo Sample", [{ param: "proj" }, { param: "wave" }], "https://bravo.example/q/{{pid}}?w={{wave}}", false]);
  assert.ok((def.flow as { type: string; fields?: { name: string }[] }[]).some((n) => n.type === "embedded_data" && n.fields!.some((f) => f.name === "wave")), "a newly mapped value is captured from the link");
  assert.equal(JSON.stringify(def.panels!.filter((p) => p.key !== "bravo")), JSON.stringify(JSON.parse(before).filter((p: { key: string }) => p.key !== "bravo")), "the other vendors are untouched");
});

test("a link is previewed with sample values, and what is wrong with it is said", () => {
  const def = three();
  const p = (key: string) => def.panels!.find((x) => x.key === key)!;
  assert.deepEqual(previewVendorLink(p("acme-panels"), "complete"), { url: "https://acme.example/end?status=1&rid=TEST12345", problems: [] });
  assert.deepEqual(previewVendorLink(p("bravo"), "complete", { pid: "R 1" }), { url: "https://bravo.example/r/PROJ1/success/R%201", problems: [] });
  assert.deepEqual(previewVendorLink(p("cedar-research"), "screenout"), { url: null, problems: [] }, "no link typed: nothing to preview, nothing wrong");
  for (const [link, re] of [["http://acme.example/x", /must start with https/], ["acme.example/x", /not a valid web address/], ["https://localhost/x", /public address/], ["https://u:p@acme.example/x", /user name or password/], ["https://acme.example/x?id={{respondent}}", /\{\{respondent\}\} is not a value this panel captures/], ["javascript:alert(1)", /must start with https/]] as const) {
    ok(updateVendor(def, "acme-panels", { redirects: { complete: link } }));
    const v = previewVendorLink(p("acme-panels"), "complete");
    assert.equal(v.url, null, link);
    assert.match(v.problems.join("; "), re, link);
    assert.equal(journey(def, { rp: "acme-panels", rid: "A-1" }, 2), "complete: (no redirect)", `a link that is not usable sends nobody anywhere: ${link}`);
  }
});

test("the vendor's links pasted in one go fill the boxes; what cannot be told apart fills nothing", () => {
  const def = study();
  ok(addVendor(def, "Delta"));
  const r = pasteVendorLinks(def, "delta", "Complete: https://delta.example/c?status=complete&rid=[RID]\nScreenout https://delta.example/c?status=screenout&rid=[RID]\nQuota full: https://delta.example/c?status=quotafull&rid=[RID]\nTerminate: https://delta.example/c?status=quality&rid=[RID]");
  assert.deepEqual([r.ok, (r as { filled?: string[] }).filled], [true, ["complete", "screenout", "quota_full", "terminate"]]);
  const d = def.panels![0];
  assert.deepEqual([d.idParam, d.redirects.complete, d.redirects.quota_full], ["rid", "https://delta.example/c?status=complete&rid={{pid}}", "https://delta.example/c?status=quotafull&rid={{pid}}"]);
  assert.equal(journey(def, { rp: "delta", rid: "D-1" }, 1), "screened: https://delta.example/c?status=screenout&rid=D-1");
  const before = JSON.stringify(def.panels);
  assert.match(why(pasteVendorLinks(def, "delta", "nothing here")), /No web address was found/);
  assert.equal(JSON.stringify(def.panels), before);
});

test("a vendor's identifier can be changed: its rules follow it, its link changes, and no other vendor may already have it", () => {
  const def = three();
  def.exitRules = [{ id: "r1", name: "Acme", enabled: true, outcomes: [], quotaIds: [], when: rule("rp", "eq", "acme-panels") as never, url: "https://own.example/a" }, { id: "r2", name: "Two", enabled: true, outcomes: [], quotaIds: [], when: rule("rp", "in", ["acme-panels", "bravo"]) as never, url: "https://own.example/b" }] as ExitRule[];
  assert.match(why(renameVendorKey(def, "acme-panels", "bravo")), /Another vendor on this study already has the identifier “bravo”/);
  assert.match(why(renameVendorKey(def, "acme-panels", "Has Space")), /lowercase letters, digits/);
  assert.deepEqual(renameVendorKey(def, "acme-panels", " ACME "), { ok: true, key: "acme" });
  assert.deepEqual(def.exitRules!.map((r) => (r.when as { value: unknown }).value), ["acme", ["acme", "bravo"]]);
  assert.equal(vendorLinkQuery(def.panels![0]), "rp=acme&rid=[RID]");
  assert.equal(journey(def, { rp: "acme", rid: "A-1" }, 2), "complete: https://own.example/a");
  assert.ok((def.flow as { id: string }[]).some((n) => n.id === "ed_vendor_acme") && !(def.flow as { id: string }[]).some((n) => n.id === "ed_vendor_acme_panels"));
  assert.deepEqual(checkExitRules(def), []);
});

test("removing a vendor removes only that vendor; a rule that named it is pointed out", () => {
  const def = three();
  def.exitRules = [{ id: "r1", name: "Bravo", enabled: true, outcomes: [], quotaIds: [], when: rule("rp", "eq", "bravo") as never, url: "https://own.example/b" }] as ExitRule[];
  const others = JSON.stringify(def.panels!.filter((p) => p.key !== "bravo"));
  ok(removeVendor(def, "bravo"));
  assert.equal(JSON.stringify(def.panels), others);
  assert.ok(!(def.flow as { id: string }[]).some((n) => n.id === "ed_vendor_bravo"));
  assert.match(checkExitRules(def)[0].message, /“Bravo” is for a vendor \(“bravo”\) that is not on this study/);
  assert.equal(journey(def, { rp: "acme-panels", rid: "A-1" }, 2), "complete: https://acme.example/end?status=1&rid=A-1", "the others still leave by their own links");
  ok(removeVendor(def, "acme-panels")); ok(removeVendor(def, "cedar-research"));
  assert.equal(def.panels, undefined, "the last vendor out leaves the study as it was before vendors");
  assert.ok(!(def.flow as { type: string }[]).some((n) => n.type === "embedded_data"));
  assert.match(why(removeVendor(def, "bravo")), /no longer on this study/);
});

test("the test table: every vendor, nobody's respondent and an identifier nobody has, by every way of leaving", () => {
  const def = three();
  def.exitRules = [{ id: "r1", name: "Cedar screen-outs", enabled: true, outcomes: ["screened"], quotaIds: [], when: rule("rp", "eq", "cedar-research") as never, url: "https://hub.example/so?v={{ed.rp}}" }] as ExitRule[];
  const rows = vendorTestTable(def);
  const cell = (who: string, outcome: string) => rows.find((r) => r.who === who && r.outcome === outcome)!;
  assert.equal(rows.length, 5 * 4);
  assert.deepEqual([cell("Acme Panels", "quota_full").decision.url, cell("Acme Panels", "quota_full").decision.by, cell("Acme Panels", "quota_full").ok], ["https://acme.example/end?status=3&rid=TEST12345", "vendor", true]);
  assert.deepEqual([cell("Bravo", "complete").decision.url, cell("Bravo", "complete").ok], ["https://bravo.example/r/PROJ1/success/TEST12345", true]);
  assert.deepEqual([cell("Bravo", "terminate").decision.url, cell("Bravo", "terminate").ok], [undefined, false], "Bravo has no termination link");
  assert.match(cell("Bravo", "terminate").note, /no link for this/);
  assert.deepEqual([cell("Cedar Research", "screenout").decision.url, cell("Cedar Research", "screenout").decision.by, cell("Cedar Research", "screenout").ok], ["https://hub.example/so?v=cedar-research", "rule", true]);
  assert.deepEqual([cell("No vendor", "complete").decision.url, cell("No vendor", "complete").ok, cell("No vendor", "complete").note], [undefined, true, "no redirect: the end message is shown"]);
  assert.deepEqual([cell("An identifier no vendor has", "complete").decision.url, cell("An identifier no vendor has", "complete").ok], [undefined, true]);
  assert.ok(rows.filter((r) => r.kind === "vendor" && r.vendor === "acme-panels").every((r) => r.decision.url!.startsWith("https://acme.example/")), "no vendor's respondent is ever sent to another vendor's link");
});
