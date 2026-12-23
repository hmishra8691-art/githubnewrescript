import test from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type ExitRule } from "@rescript/schema";
import { applySurveyActions, coerceSurveyActions } from "./surveyActions.js";
import { createResponseState } from "./state.js";
import { advance, start, setAnswer } from "./flow.js";
import { checkExitRules, exitCondition, exitFields, moveExitRule, readExitCondition, resolveExit, safeExitUrl } from "./exitRules.js";

/*
 * REDIRECT RULES AT THE END OF THE SURVEY (2026-12-25). Every test here walks a respondent through the real flow
 * engine (start, answer, advance) and reads where they are sent, because the claim is about the whole journey:
 * the right person, leaving the right way, goes to the right link, and everyone else leaves exactly as before.
 */
const rule = (ref: string, operator: string, value: unknown, kind = "embedded") => ({ type: "rule", source: { kind, ref }, operator, value });
const A = ["https://acme-sample.com/end?status=complete&rid=[RID]", "https://acme-sample.com/end?status=screenout&rid=[RID]", "https://acme-sample.com/end?status=quotafull&rid=[RID]", "https://acme-sample.com/end?status=quality&rid=[RID]"];
const B = ["https://survey.bravo.io/r/success?uid={{uid}}&proj=771", "https://survey.bravo.io/r/term?uid={{uid}}&proj=771", "https://survey.bravo.io/r/overquota?uid={{uid}}&proj=771", "https://survey.bravo.io/r/security?uid={{uid}}&proj=771"];
const C = ["https://cedar.example/c?x=[ID]&s=complete", "https://cedar.example/c?x=[ID]&s=screenout", "https://cedar.example/c?x=[ID]&s=quotafull", "https://cedar.example/c?x=[ID]&s=terminate"];

/** Q1: 1 = under 18 (screened out by a skip rule), 2 = adult (counts in the quota), 3 = prefer not to say. Three vendors. One quota, checked after Q1. */
function study(rules: Partial<ExitRule>[] = [], more: { quotaLink?: string; endLink?: string } = {}) {
  let def = SurveyDefinition.parse({
    meta: { id: "s", code: "S1", title: "Study", version: "1.0", schemaVersion: 1, status: "draft" },
    questions: [{
      id: "q1", code: "Q1", type: "single_select", text: "Age?", variableName: "Q1",
      options: [{ code: 1, label: "Under 18" }, { code: 2, label: "18+" }, { code: 3, label: "Prefer not to say" }],
      skipLogic: [{ id: "sk1", when: rule("q1", "eq", 1, "question"), target: { kind: "terminate", status: "screened" } }],
    }],
    embeddedData: [{ name: "src", label: "Traffic source" }, { name: "ret", label: "Return address", dataType: "url" }],
    quotas: [
      { id: "qa", name: "Adults", mode: "hard", cells: [{ id: "c1", label: "18+", when: rule("q1", "eq", 2, "question"), limit: 1, limitType: "count" }], onFull: { kind: more.quotaLink ? "redirect" : "terminate", ...(more.quotaLink ? { url: more.quotaLink } : {}) }, countStatus: ["complete"] },
      { id: "qb", name: "Unsure", mode: "hard", cells: [{ id: "c3", label: "Unsure", when: rule("q1", "eq", 3, "question"), limit: 1, limitType: "count" }], onFull: { kind: "terminate" }, countStatus: ["complete"] },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["q1"] }, { type: "quota_check", id: "qc", quotaIds: ["qa", "qb"], onFull: { kind: more.quotaLink ? "redirect" : "terminate", ...(more.quotaLink ? { url: more.quotaLink } : {}) } },
      { type: "end", id: "e1", status: "complete", ...(more.endLink ? { redirectUrl: more.endLink } : {}) }],
  });
  for (const [name, urls] of [["Acme", A], ["Bravo", B], ["Cedar", C]] as const) {
    const c = coerceSurveyActions([{ op: "add_vendor", name, urls }] as never);
    assert.deepEqual(c.rejected, []);
    def = applySurveyActions(def, c.actions).def;
  }
  def.exitRules = rules.map((r, i) => ({ id: `r${i + 1}`, enabled: true, outcomes: [], quotaIds: [], url: "", ...r })) as ExitRule[];
  return SurveyDefinition.parse(JSON.parse(JSON.stringify(def)));
}
/** one respondent, start to finish: who they are (what their link carried), what they answer, and how full the quotas are */
function journey(def: SurveyDefinition, embedded: Record<string, string>, answer: number, counts: Record<string, Record<string, number>> = {}) {
  const state = createResponseState(def, { embedded });
  start(def, state, counts);
  setAnswer(def, state, "q1", answer);
  const r = advance(def, state, counts);
  return { status: r.endStatus, url: r.redirectUrl, rule: r.exitRuleId };
}
const FULL_A = { qa: { c1: 1 } }, FULL_B = { qb: { c3: 1 } };
const acme = { rp: "acme", rid: "A-1" }, bravo = { rp: "bravo", uid: "B-1" }, cedar = { rp: "cedar", x: "C-1" };

test("a survey with no rules routes exactly as before: vendors by their own links, everyone else by what the end says", () => {
  const def = study();
  assert.deepEqual(journey(def, acme, 2), { status: "complete", url: "https://acme-sample.com/end?status=complete&rid=A-1", rule: undefined });
  assert.deepEqual(journey(def, bravo, 1), { status: "screened", url: "https://survey.bravo.io/r/term?uid=B-1&proj=771", rule: undefined });
  assert.deepEqual(journey(def, cedar, 2, FULL_A), { status: "quota_full", url: "https://cedar.example/c?x=C-1&s=quotafull", rule: undefined });
  assert.deepEqual(journey(def, {}, 2), { status: "complete", url: undefined, rule: undefined });
  assert.equal(SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(study())), exitRules: undefined }).exitRules, undefined, "a survey that never had rules gains no field");
});

test("the brief's table: Vendor A to URL A, Vendor B to URL B, Vendor C to URL C; no match leaves the default", () => {
  const def = study([
    { name: "Vendor A", outcomes: ["complete"], when: rule("rp", "eq", "acme") as never, url: "https://a.example/done?id={{ed.rid}}" },
    { name: "Vendor B", outcomes: ["complete"], when: rule("rp", "eq", "bravo") as never, url: "https://b.example/done?id={{ed.uid}}" },
    { name: "Vendor C", outcomes: ["complete"], when: rule("rp", "eq", "cedar") as never, url: "https://c.example/done" },
  ]);
  assert.deepEqual(journey(def, acme, 2), { status: "complete", url: "https://a.example/done?id=A-1", rule: "r1" });
  assert.deepEqual(journey(def, bravo, 2), { status: "complete", url: "https://b.example/done?id=B-1", rule: "r2" });
  assert.deepEqual(journey(def, cedar, 3), { status: "complete", url: "https://c.example/done", rule: "r3" });
  assert.deepEqual(journey(def, {}, 2), { status: "complete", url: undefined, rule: undefined }, "nobody's respondent: the end message, as before");
  assert.deepEqual(journey(def, { src: "newsletter" }, 2), { status: "complete", url: undefined, rule: undefined });
});

test("a rule is for the ways of leaving it names: a 'completed' rule does not touch a screen-out or a full quota", () => {
  const def = study([{ name: "Vendor A completes", outcomes: ["complete"], when: rule("rp", "eq", "acme") as never, url: "https://a.example/done" }]);
  assert.equal(journey(def, acme, 2).url, "https://a.example/done");
  assert.deepEqual(journey(def, acme, 1), { status: "screened", url: "https://acme-sample.com/end?status=screenout&rid=A-1", rule: undefined }, "screened out: Acme's own screen-out link");
  assert.deepEqual(journey(def, acme, 2, FULL_A), { status: "quota_full", url: "https://acme-sample.com/end?status=quotafull&rid=A-1", rule: undefined }, "quota full: Acme's own quota-full link. The vendor rule and the quota are separate things");
  const every = study([{ name: "Vendor A, however they leave", when: rule("rp", "eq", "acme") as never, url: "https://a.example/all" }]);
  assert.deepEqual([journey(every, acme, 2).url, journey(every, acme, 1).url, journey(every, acme, 2, FULL_A).url], ["https://a.example/all", "https://a.example/all", "https://a.example/all"], "no outcome named: every one");
});

test("a full quota does what the quota says, unless a rule is written for exactly that", () => {
  const plain = study([], { quotaLink: "https://own.example/overquota?r={{response.id}}" });
  assert.match(journey(plain, {}, 2, FULL_A).url!, /^https:\/\/own\.example\/overquota\?r=/, "nobody's respondent: the quota's own link");
  assert.equal(journey(plain, acme, 2, FULL_A).url, "https://acme-sample.com/end?status=quotafull&rid=A-1", "a vendor's respondent: the vendor's quota-full link");
  assert.equal(journey(plain, {}, 2).status, "complete", "a respondent who qualifies for a cell with room continues to the end");

  const def = study([
    { name: "Adults quota full, Acme", outcomes: ["quota_full"], quotaIds: ["qa"], when: rule("rp", "eq", "acme") as never, url: "https://a.example/adults-full" },
    { name: "Any quota full, organic", outcomes: ["quota_full"], when: rule("src", "eq", "organic") as never, url: "https://own.example/sorry" },
  ], { quotaLink: "https://own.example/overquota" });
  assert.deepEqual(journey(def, acme, 2, FULL_A), { status: "quota_full", url: "https://a.example/adults-full", rule: "r1" });
  assert.deepEqual(journey(def, acme, 3, FULL_B), { status: "quota_full", url: "https://acme-sample.com/end?status=quotafull&rid=A-1", rule: undefined }, "the OTHER quota is full: the rule names Adults, so Acme's own link");
  assert.deepEqual(journey(def, { src: "organic" }, 3, FULL_B), { status: "quota_full", url: "https://own.example/sorry", rule: "r2" });
  assert.deepEqual(journey(def, bravo, 2, FULL_A), { status: "quota_full", url: "https://survey.bravo.io/r/overquota?uid=B-1&proj=771", rule: undefined });
  assert.deepEqual(journey(def, {}, 2, FULL_A), { status: "quota_full", url: "https://own.example/overquota", rule: undefined });
  assert.deepEqual(journey(def, acme, 2), { status: "complete", url: "https://acme-sample.com/end?status=complete&rid=A-1", rule: undefined }, "the quota has room: nothing about quota rules applies");
});

test("rules are read from the top and the first that applies wins; moving a rule changes who goes where", () => {
  const rules = [
    { name: "Everyone from the newsletter", when: rule("src", "eq", "newsletter") as never, url: "https://own.example/newsletter" },
    { name: "Acme", when: rule("rp", "eq", "acme") as never, url: "https://a.example/acme" },
  ];
  const both = { ...acme, src: "newsletter" };
  assert.equal(journey(study(rules), both, 2).url, "https://own.example/newsletter");
  const moved = study(moveExitRule(rules as unknown as ExitRule[], 1, 0));
  assert.deepEqual(moved.exitRules!.map((r) => r.name), ["Acme", "Everyone from the newsletter"]);
  assert.equal(journey(moved, both, 2).url, "https://a.example/acme");
  assert.deepEqual(moveExitRule(rules as unknown as ExitRule[], 5, 0), rules, "a place that does not exist: nothing");
});

test("a default for everyone else is a rule with no condition, at the bottom; a rule that is switched off is not read", () => {
  const def = study([
    { name: "Acme", outcomes: ["complete"], when: rule("rp", "eq", "acme") as never, url: "https://a.example/acme" },
    { name: "Off", enabled: false, outcomes: ["complete"], url: "https://own.example/off" },
    { name: "Everyone else who completes", outcomes: ["complete"], url: "https://own.example/thanks" },
  ]);
  assert.equal(journey(def, acme, 2).url, "https://a.example/acme");
  assert.deepEqual(journey(def, bravo, 2), { status: "complete", url: "https://own.example/thanks", rule: "r3" }, "the default outranks a vendor's own link: it says 'everyone else'");
  assert.equal(journey(def, {}, 3).url, "https://own.example/thanks");
  assert.equal(journey(def, bravo, 1).url, "https://survey.bravo.io/r/term?uid=B-1&proj=771", "and it is only for completes");
});

test("a value passed on the link, several values at once, and an answer can each decide; a missing value matches nothing", () => {
  const def = study([
    { name: "Paid traffic", when: rule("src", "in", ["fb", "google"]) as never, url: "https://own.example/paid?s={{ed.src}}" },
    { name: "Would not say", outcomes: ["complete"], when: rule("q1", "eq", 3, "question") as never, url: "https://own.example/unsure" },
  ]);
  assert.equal(journey(def, { src: "fb" }, 2).url, "https://own.example/paid?s=fb");
  assert.equal(journey(def, { src: "google" }, 1).url, "https://own.example/paid?s=google");
  assert.equal(journey(def, { src: "tiktok" }, 2).url, undefined);
  assert.equal(journey(def, {}, 2).url, undefined, "no source on the link: no rule, the default");
  assert.equal(journey(def, {}, 3).url, "https://own.example/unsure");
  assert.equal(journey(def, { src: "FB" }, 2).url, undefined, "values are compared as written");
});

test("a link is followed only if it is a real web address after its values are filled in; otherwise the next rule is tried and the reason is kept", () => {
  for (const [url, ok] of [["https://a.example/x?y=1", true], ["http://a.example", true], ["javascript:alert(1)", false], ["data:text/html,hi", false], ["/relative/path", false], ["//a.example/x", false], ["https://", false], ["https://user:pw@a.example/", false], ["https://a.example/<script>", false], ["", false], [" https://a.example/ok ", true]] as const)
    assert.equal(!!safeExitUrl(url), ok, url);
  const def = study([
    { name: "Scripted", when: rule("rp", "eq", "acme") as never, url: "javascript:alert(document.cookie)" },
    { name: "Back where they came from", when: rule("rp", "eq", "acme") as never, url: "{{ed.ret}}/done" },
    { name: "Acme fallback", when: rule("rp", "eq", "acme") as never, url: "https://a.example/fallback" },
  ]);
  assert.deepEqual(journey(def, acme, 2), { status: "complete", url: "https://a.example/fallback", rule: "r3" }, "no return address on the link: the first two rules have no usable link");
  assert.equal(journey(def, { ...acme, ret: "https://panel.example/r" }, 2).url, "https://panel.example/r/done");
  assert.equal(journey(def, { ...acme, ret: "javascript:alert(1)//" }, 2).url, "https://a.example/fallback", "a hostile value on the link cannot become the destination");
  const d = resolveExit(def, { embedded: acme, sessionId: "x" } as never, { status: "complete" });
  assert.deepEqual(d.skipped.map((x) => x.ruleId), ["r1", "r2"]);
  assert.match(d.skipped[1].why, /“Back where they came from” applies, but its link is not a usable web address/);
  const only = study([{ name: "Scripted", url: "javascript:alert(1)" }]);
  assert.equal(journey(only, acme, 2).url, "https://acme-sample.com/end?status=complete&rid=A-1", "with nothing usable, the respondent leaves as before");
});

test("the survey's own routing mid-interview is not an exit and is never rerouted", () => {
  const def = study([{ name: "Everyone", url: "https://own.example/everyone" }]);
  def.flow.splice(1, 1, { type: "redirect", id: "rd", url: "https://own.example/handoff" } as never);
  assert.deepEqual(journey(def, acme, 2), { status: "complete", url: "https://own.example/handoff", rule: undefined }, "a Redirect element in the flow");
  const skip = study([{ name: "Everyone", url: "https://own.example/everyone" }]);
  skip.questions[0].skipLogic = [{ id: "sk9", when: rule("q1", "eq", 3, "question"), target: { kind: "url", ref: "https://own.example/skip-to" } }] as never;
  assert.equal(journey(skip, {}, 3).url, "https://own.example/skip-to", "a skip rule that jumps to an address");
  assert.equal(journey(skip, {}, 2).url, "https://own.example/everyone");
});

test("the end's own link is the default for everyone a rule does not name", () => {
  const def = study([{ name: "Acme", when: rule("rp", "eq", "acme") as never, url: "https://a.example/acme" }], { endLink: "https://own.example/thank-you" });
  assert.equal(journey(def, acme, 2).url, "https://a.example/acme");
  assert.equal(journey(def, {}, 2).url, "https://own.example/thank-you");
  assert.deepEqual(resolveExit(def, { embedded: {}, sessionId: "x" } as never, { status: "complete", current: "https://own.example/thank-you" }).by, "survey");
  assert.deepEqual(resolveExit(def, { embedded: bravo, sessionId: "x" } as never, { status: "complete", current: "https://own.example/thank-you" }).by, "vendor");
  assert.deepEqual(resolveExit(def, { embedded: {}, sessionId: "x" } as never, { status: "in_progress" }), { url: undefined, by: "none", why: "no redirect: the end message is shown", skipped: [] }, "not an end: no rule is read");
});

test("a rule's 'who' is written from a field and ticked values, and read back; anything else in the definition is left for an expert", () => {
  const def = study();
  const fields = exitFields(def);
  assert.deepEqual(fields.map((f) => `${f.group}:${f.key}:${f.values.length}`), ["Vendor:vendor:3", "Hidden values:embedded:src:0", "Hidden values:embedded:ret:0", "Questions:question:q1:3"]);
  assert.deepEqual(fields[0].values, [{ value: "acme", label: "Acme" }, { value: "bravo", label: "Bravo" }, { value: "cedar", label: "Cedar" }]);
  const one = exitCondition(fields[0], ["acme"]), two = exitCondition(fields[0], ["acme", "cedar", "acme", " "]);
  assert.deepEqual(one, rule("rp", "eq", "acme"));
  assert.deepEqual(two, rule("rp", "in", ["acme", "cedar"]));
  assert.equal(exitCondition(fields[0], []), undefined, "nothing ticked: everyone");
  assert.deepEqual(readExitCondition(def, one), { kind: "simple", fieldKey: "vendor", values: ["acme"] });
  assert.deepEqual(readExitCondition(def, two), { kind: "simple", fieldKey: "vendor", values: ["acme", "cedar"] });
  assert.deepEqual(readExitCondition(def, exitCondition(fields[3], ["3"])), { kind: "simple", fieldKey: "question:q1", values: ["3"] });
  assert.deepEqual(readExitCondition(def, undefined), { kind: "everyone" });
  assert.deepEqual(readExitCondition(def, { type: "group", op: "and", children: [one!, two!] } as never), { kind: "advanced" });
  assert.deepEqual(readExitCondition(def, rule("src", "contains", "fb") as never), { kind: "advanced" });
  assert.deepEqual(readExitCondition(def, rule("unknown_field", "eq", "x") as never), { kind: "advanced" });
});

test("what is wrong with the rules is said before fieldwork", () => {
  const def = study([
    { name: "No link", when: rule("rp", "eq", "acme") as never, url: "" },
    { name: "Not a web address", url: "javascript:alert(1)", outcomes: ["terminated"] },
    { name: "Gone quota", outcomes: ["quota_full"], quotaIds: ["deleted"], url: "https://own.example/q" },
    { name: "Quota but not quota-full", outcomes: ["complete"], quotaIds: ["qa"], url: "https://own.example/q" },
    { name: "Unknown value", when: rule("campaign", "eq", "x") as never, url: "https://own.example/c" },
    { name: "Unknown vendor", when: rule("rp", "eq", "delta") as never, url: "https://own.example/d" },
    { name: "Everyone who completes", outcomes: ["complete"], url: "https://own.example/all" },
    { name: "Never reached", outcomes: ["complete"], when: rule("rp", "eq", "bravo") as never, url: "https://b.example/late" },
    { name: "Plain http", outcomes: ["screened"], url: "http://own.example/s" },
  ]);
  const said = checkExitRules(def).map((c) => `${c.level}: ${c.message}`);
  const has = (re: RegExp) => assert.ok(said.some((s) => re.test(s)), `${re} in\n${said.join("\n")}`);
  has(/^problem: “No link”: Enter a URL/);
  has(/^problem: “Not a web address”: URL must start with https/);
  has(/^problem: “Gone quota” names a quota that no longer exists/);
  has(/^problem: “Quota but not quota-full” names a quota but is not for “Quota full”/);
  has(/^warning: “Unknown value” reads “campaign”, which is not among the survey's hidden values/);
  has(/^problem: “Unknown vendor” is for a vendor \(“delta”\) that is not on this study/);
  has(/^warning: “Everyone who completes” is for everyone, so the rule below it \(“Never reached”\) can never apply/);
  has(/^warning: “Plain http”: http:\/\/ is not encrypted/);
  assert.deepEqual(checkExitRules(study([{ name: "Acme", when: rule("rp", "eq", "acme") as never, url: "https://a.example/x?id={{ed.rid}}" }])), []);
  assert.deepEqual(checkExitRules(study()), []);
});
