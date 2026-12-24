/**
 * EXIT REDIRECTS — the whole journey, in two browsers' worth of work:
 *
 *   STUDIO   the rules are made on the Exit Redirects screen (vendor ticked, hidden value typed, quota chosen, link
 *            typed), reordered, checked and tried there. The survey definition is read back after each step.
 *   RUNNER   that same definition, as the Studio left it, is handed to the real respondent app (/preview), and
 *            respondents are walked through it: from each vendor, from no vendor, with a hidden value on the link,
 *            completing, screened out, and hitting a full quota. Where each would be sent is read off the page.
 *
 * Nothing is saved to a database and no link is followed (the preview says where it would redirect).
 *
 *   node scripts/exit-rules-test.mjs      (Studio on :3000, runtime on :3001)
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { openPreview } from "./lib/preview.mjs";
import { SurveyDefinition } from "../packages/schema/dist/index.js";
import { applySurveyActions, coerceSurveyActions } from "../packages/engine/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;

const rule = (ref, operator, value, kind = "embedded") => ({ type: "rule", source: { kind, ref }, operator, value });
const A = ["https://acme-sample.com/end?status=complete&rid=[RID]", "https://acme-sample.com/end?status=screenout&rid=[RID]", "https://acme-sample.com/end?status=quotafull&rid=[RID]", "https://acme-sample.com/end?status=quality&rid=[RID]"];
const B = ["https://survey.bravo.io/r/success?uid={{uid}}&proj=771", "https://survey.bravo.io/r/term?uid={{uid}}&proj=771", "https://survey.bravo.io/r/overquota?uid={{uid}}&proj=771", "https://survey.bravo.io/r/security?uid={{uid}}&proj=771"];
const C = ["https://cedar.example/c?x=[ID]&s=complete", "https://cedar.example/c?x=[ID]&s=screenout", "https://cedar.example/c?x=[ID]&s=quotafull", "https://cedar.example/c?x=[ID]&s=terminate"];
let def = SurveyDefinition.parse({
  meta: { id: "sandbox", code: "SANDBOX", title: "Exit study", version: "1.0" },
  questions: [{
    id: "q1", code: "Q1", type: "single_select", text: "How old are you?", variableName: "AGE",
    options: [{ code: 1, label: "Under 18" }, { code: 2, label: "18 or over" }],
    skipLogic: [{ id: "sk1", when: rule("q1", "eq", 1, "question"), target: { kind: "terminate", status: "screened" } }],
  }],
  embeddedData: [{ name: "src", label: "Traffic source" }],
  quotas: [{ id: "qa", name: "Adults", mode: "hard", cells: [{ id: "c1", label: "18 or over", when: rule("q1", "eq", 2, "question"), limit: 1, limitType: "count" }], onFull: { kind: "terminate" }, countStatus: ["complete"] }],
  flow: [{ type: "embedded_data", id: "ed_src", title: "Traffic source", fields: [{ name: "src", source: "url" }] }, { type: "page", id: "p1", title: "Page 1", questionIds: ["q1"] }, { type: "quota_check", id: "qc", quotaIds: ["qa"], onFull: { kind: "terminate" } }, { type: "end", id: "e1", status: "complete" }],
});
for (const [name, urls] of [["Acme", A], ["Bravo", B], ["Cedar", C]]) def = applySurveyActions(def, coerceSurveyActions([{ op: "add_vendor", name, urls }]).actions).def;

const h = await openHarness();
const page = h.page;
await h.loadDef(JSON.parse(JSON.stringify(def)));
const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
const open = async () => { await h.goTab("JSON"); await h.goTab("Vendors & Redirects"); await page.waitForSelector('[data-testid="exit-rules"]'); };
const R = (i) => `[data-testid="xr-rule"] >> nth=${i}`;
const r = (i) => page.locator('[data-testid="xr-rule"]').nth(i);
const rules = async () => (await h.readDef()).exitRules ?? [];

/* ============================================================ STUDIO */
console.log("\nSTUDIO: MAKING THE RULES");
await open();
assert.match((await texts('[data-testid="xr-empty"]'))[0], /No rules yet: everyone leaves by their vendor's link or the end of the survey, as before/);
assert.match((await texts('[data-testid="xr-order"]'))[0], /These rules.*The respondent's vendor's own link.*\(Acme, Bravo, Cedar\).*What the end itself says/);
assert.equal((await h.readDef()).exitRules, undefined);
ok("a study with no rules says so, and states the order: rules, then the vendor's own link, then what the end says");

await open();
await page.click('[data-testid="xr-add"]');
await r(0).locator('[data-testid="xr-name"]').fill("Vendor A");
await r(0).locator('[data-testid="xr-field"]').selectOption("vendor");
assert.match((await r(0).locator('[data-testid="xr-need-value"]').innerText()), /Tick at least one, or this rule applies to nobody/);
await r(0).locator('[data-testid="xr-value-acme"]').check();
assert.match(await r(0).locator('[data-testid="xr-url-error"]').innerText(), /Enter a URL/);
await r(0).locator('[data-testid="xr-url"]').fill("javascript:alert(1)");
assert.match(await r(0).locator('[data-testid="xr-url-error"]').innerText(), /URL must start with https/);
await r(0).locator('[data-testid="xr-url"]').fill("https://a.example/done?id={{ed.rid}}");
assert.equal(await r(0).locator('[data-testid="xr-url-error"]').count(), 0);

await page.click('[data-testid="xr-add"]');
await r(1).locator('[data-testid="xr-name"]').fill("Vendors B and C");
await r(1).locator('[data-testid="xr-field"]').selectOption("vendor");
await r(1).locator('[data-testid="xr-value-bravo"]').check();
await r(1).locator('[data-testid="xr-value-cedar"]').check();
await r(1).locator('[data-testid="xr-url"]').fill("https://bc.example/done");

await page.click('[data-testid="xr-add"]');
await r(2).locator('[data-testid="xr-name"]').fill("Paid traffic, however they leave");
await r(2).locator('[data-testid="xr-field"]').selectOption("embedded:src");
await r(2).locator('[data-testid="xr-text-values"]').fill("fb, google");
await r(2).locator('[data-testid="xr-text-values"]').blur();
await r(2).locator('[data-testid="xr-outcome-complete"]').uncheck();
await r(2).locator('[data-testid="xr-url"]').fill("https://own.example/paid?s={{ed.src}}");

await page.click('[data-testid="xr-add"]');
await r(3).locator('[data-testid="xr-name"]').fill("Adults full, Acme");
await r(3).locator('[data-testid="xr-field"]').selectOption("vendor");
await r(3).locator('[data-testid="xr-value-acme"]').check();
await r(3).locator('[data-testid="xr-outcome-complete"]').uncheck();
await r(3).locator('[data-testid="xr-outcome-quota_full"]').check();
await r(3).locator('[data-testid="xr-quota-qa"]').check();
await r(3).locator('[data-testid="xr-url"]').fill("https://a.example/adults-full?id={{ed.rid}}");
if (shots) await page.locator('[data-testid="exit-rules"]').screenshot({ path: `${shots}/exit-rules.png` });

let made = await rules();
assert.deepEqual(made.map((x) => [x.name, x.outcomes, x.quotaIds, x.when, x.url]), [
  ["Vendor A", ["complete"], [], rule("rp", "eq", "acme"), "https://a.example/done?id={{ed.rid}}"],
  ["Vendors B and C", ["complete"], [], rule("rp", "in", ["bravo", "cedar"]), "https://bc.example/done"],
  ["Paid traffic, however they leave", [], [], rule("src", "in", ["fb", "google"]), "https://own.example/paid?s={{ed.src}}"],
  ["Adults full, Acme", ["quota_full"], ["qa"], rule("rp", "eq", "acme"), "https://a.example/adults-full?id={{ed.rid}}"],
]);
ok("four rules made by ticking and typing, no condition written: a vendor; two vendors ticked together; a hidden value with two values, for every way of leaving; a named quota when full, for one vendor. A link that is not a web address is refused in words");

console.log("\nSTUDIO: PRIORITY, CHECKS, TRY IT");
await open();
await r(3).locator('[data-testid="xr-up"]').click();
await r(2).locator('[data-testid="xr-up"]').click();
assert.deepEqual(await page.$$eval('[data-testid="xr-rule"]', (els) => els.map((e) => e.dataset.ruleName)), ["Vendor A", "Adults full, Acme", "Vendors B and C", "Paid traffic, however they leave"]);
await page.dragAndDrop(`${R(3)} >> .drag-grip`, R(0), { targetPosition: { x: 300, y: 4 } });
assert.deepEqual(await page.$$eval('[data-testid="xr-rule"]', (els) => els.map((e) => e.dataset.ruleName)), ["Paid traffic, however they leave", "Vendor A", "Adults full, Acme", "Vendors B and C"]);
ok("a rule's priority is changed with ↑ ↓ or by dragging it; the list is the order the rules are read in");

await page.click('[data-testid="xr-add-default"]');
await r(4).locator('[data-testid="xr-url"]').fill("https://own.example/thanks");
await r(4).locator('[data-testid="xr-up"]').click();
assert.ok((await texts('[data-testid="xr-check"]')).some((t) => /“Everyone else” is for everyone, so the rule below it \(“Vendors B and C”\) can never apply\. Move it to the bottom/.test(t)));
await r(3).locator('[data-testid="xr-down"]').click();
assert.ok(!(await texts('[data-testid="xr-check"]')).some((t) => /can never apply/.test(t)));
ok("a default for everyone else is one click; put above another rule, the screen says that rule can never apply, until it is moved to the bottom");

const tryIt = async (vendor, status, more = {}) => {
  await page.selectOption('[data-testid="xr-try-vendor"]', vendor);
  await page.selectOption('[data-testid="xr-try-status"]', status);
  await page.fill('[data-testid="xr-try-src"]', more.src ?? "");
  return [(await texts('[data-testid="xr-try-url"]'))[0], await page.getAttribute('[data-testid="xr-try-result"]', "data-by")];
};
assert.deepEqual(await tryIt("acme", "complete"), ["https://a.example/done?id=TEST-ID", "rule"]);
assert.deepEqual(await tryIt("cedar", "complete"), ["https://bc.example/done", "rule"]);
assert.deepEqual(await tryIt("acme", "quota_full"), ["https://a.example/adults-full?id=TEST-ID", "rule"]);
assert.deepEqual(await tryIt("bravo", "quota_full"), ["https://survey.bravo.io/r/overquota?uid=TEST-ID&proj=771", "vendor"]);
assert.deepEqual(await tryIt("bravo", "screened", { src: "fb" }), ["https://own.example/paid?s=fb", "rule"]);
assert.deepEqual(await tryIt("", "complete"), ["https://own.example/thanks", "rule"]);
assert.deepEqual(await tryIt("", "screened"), ["No redirect: the end message is shown.", "none"]);
if (shots) await page.locator('[data-testid="xr-try"]').screenshot({ path: `${shots}/exit-try.png` });
ok("'Try it' sends an imagined respondent through the same function the respondent app uses: by rule, by the vendor's own link, or nowhere");

await h.goTab("JSON"); await h.goTab("Quotas");
await page.click('[data-testid="quota-open-logic"]');
await page.waitForSelector('[data-testid="qm-full-who"]');
const whoText = (await texts('[data-testid="qm-full-who"]'))[0];
assert.match(whoText, /2 redirect rules for “Quota full” are read first/);
assert.match(whoText, /Respondents from Acme leave by that vendor's own quota-full link, not by the action above/);
assert.match(whoText, /Everyone else: the action above/);
ok("the quota's own screen says who its full-action applies to: rules for quota-full first, each vendor's own link, then everyone else");

const final = await h.readDef();
assert.deepEqual(final.exitRules.map((x) => x.name), ["Paid traffic, however they leave", "Vendor A", "Adults full, Acme", "Vendors B and C", "Everyone else"]);
assert.deepEqual([final.quotas[0].onFull, final.flow.find((n) => n.type === "quota_check").onFull, final.panels.length], [{ kind: "terminate" }, { kind: "terminate" }, 3], "making rules changed no quota action and no vendor");

/* ============================================================ RUNNER */
console.log("\nRUNNER: REAL RESPONDENTS THROUGH THE DEFINITION THE STUDIO MADE");
const finish = async (search, answer, quotaCounts) => {
  const pv = await openPreview(h.browser ?? page.context().browser(), RUNTIME, { definition: final, ...(quotaCounts ? { quotaCounts } : {}) }, { search });
  await pv.click(`[data-qid="q1"] label:has-text("${answer}")`);
  await pv.click('button:has-text("Next"), [data-testid="rs-next"]');
  await pv.waitForFunction(() => /would redirect|Thank you|ended|complete|not eligible|screen/i.test(document.body.innerText), null, { timeout: 15000 });
  await pv.waitForTimeout(300);
  const el = await pv.$('[data-testid="rs-would-redirect"]');
  const text = el ? (await el.innerText()).replace(/^.*would redirect to\s*/i, "").replace(/\)\s*$/, "") : null;
  await pv.close();
  return text;
};
const ADULT = "18 or over", MINOR = "Under 18", FULL = { qa: { c1: 1 } };
assert.equal(await finish("?rp=acme&rid=A-001", ADULT), "https://a.example/done?id=A-001");
assert.equal(await finish("?rp=bravo&uid=B-900", ADULT), "https://bc.example/done");
assert.equal(await finish("?rp=cedar&x=C-7", ADULT), "https://bc.example/done");
ok("completes: Acme's respondent goes to the Vendor A link with their own id; Bravo's and Cedar's to the link the two share");
assert.equal(await finish("?rp=acme&rid=A-002", MINOR), "https://acme-sample.com/end?status=screenout&rid=A-002");
assert.equal(await finish("?rp=bravo&uid=B-901", MINOR), "https://survey.bravo.io/r/term?uid=B-901&proj=771");
ok("screen-outs: no rule is for them, so each vendor's respondent leaves by that vendor's own screen-out link, as before");
assert.equal(await finish("?src=fb", MINOR), "https://own.example/paid?s=fb");
assert.equal(await finish("?src=google&rp=acme&rid=A-003", ADULT), "https://own.example/paid?s=google");
assert.equal(await finish("?src=tiktok", ADULT), "https://own.example/thanks");
ok("a value passed on the link decides: paid traffic goes to its link however it leaves, and it is read before the vendor rule because it is higher in the list");
assert.equal(await finish("", ADULT), "https://own.example/thanks");
assert.equal(await finish("", MINOR), null);
ok("nobody's respondent: the default for completes; screened out, no redirect at all");
assert.equal(await finish("?rp=acme&rid=A-004", ADULT, FULL), "https://a.example/adults-full?id=A-004");
assert.equal(await finish("?rp=bravo&uid=B-902", ADULT, FULL), "https://survey.bravo.io/r/overquota?uid=B-902&proj=771");
assert.equal(await finish("", ADULT, FULL), null);
assert.equal(await finish("?src=fb", ADULT, FULL), "https://own.example/paid?s=fb");
ok("the Adults quota full: Acme's respondent goes to the quota rule's link, Bravo's to Bravo's own quota-full link, nobody's is ended by the quota's own action with no redirect, and paid traffic to its link");

console.log(`\n${passed} checks passed`);
await h.close();
