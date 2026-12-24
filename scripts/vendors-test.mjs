/**
 * VENDORS SET UP BY HAND, AND WHERE THEIR RESPONDENTS GO — the whole journey:
 *
 *   STUDIO   three vendors are added on the Vendors & Redirects screen: links typed, pasted, values mapped. Each
 *            link's preview, the checks and the test table are read. The survey definition is read back.
 *   RUNNER   that definition is handed to the real respondent app (/preview) and respondents are walked through
 *            it: from each vendor, with no id, with an identifier nobody has, from no vendor; completing, screened
 *            out and hitting a full quota. Where each would be sent is read off the page.
 *
 * Nothing is saved to a database and no link is followed (the preview says where it would redirect).
 *
 *   node scripts/vendors-test.mjs      (Studio on :3000, runtime on :3001)
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { openPreview } from "./lib/preview.mjs";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
const rule = (ref, operator, value, kind = "embedded") => ({ type: "rule", source: { kind, ref }, operator, value });

const def = {
  meta: { id: "sandbox", code: "SANDBOX", title: "Vendor study", version: "1.0" },
  questions: [{ id: "q1", code: "Q1", type: "single_select", text: "How old are you?", variableName: "AGE", options: [{ code: 1, label: "Under 18" }, { code: 2, label: "18 or over" }],
    skipLogic: [{ id: "sk1", when: rule("q1", "eq", 1, "question"), target: { kind: "terminate", status: "screened" } }] }],
  quotas: [{ id: "qa", name: "Adults", mode: "hard", cells: [{ id: "c1", label: "18 or over", when: rule("q1", "eq", 2, "question"), limit: 1, limitType: "count" }], onFull: { kind: "terminate" }, countStatus: ["complete"] }],
  flow: [{ type: "page", id: "p1", title: "Page 1", questionIds: ["q1"] }, { type: "quota_check", id: "qc", quotaIds: ["qa"], onFull: { kind: "terminate" } }, { type: "end", id: "e1", status: "complete" }],
};

const h = await openHarness();
const page = h.page;
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource|net::ERR|status of (401|402|404|413|501|502|503|504)/.test(m.text())) errors.push(m.text()); });
await h.loadDef(def);
const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
const open = async () => { await h.goTab("JSON"); await h.goTab("Vendors & Redirects"); await page.waitForSelector('[data-testid="vendors"]'); };
const card = (key) => `[data-testid="vn-card"][data-vendor="${key}"]`;
const url = (key, outcome) => `${card(key)} [data-testid="vn-url-row"][data-outcome="${outcome}"]`;
const expand = async (key) => { if (!(await page.$eval(card(key), (e) => e.open))) await page.click(`${card(key)} > summary`); };
const addVendor = async (name) => { await page.fill('[data-testid="vn-new-name"]', name); await page.click('[data-testid="vn-add-button"]'); };
const testCell = async (who, outcome) => { const sel = `[data-testid="vn-test-cell"][data-who="${who}"][data-outcome="${outcome}"]`; return [await page.getAttribute(sel, "data-by"), await page.getAttribute(sel, "data-ok"), (await texts(`${sel} .vn-test-url`))[0]]; };

/* ============================================================ STUDIO */
console.log("\nSTUDIO: ADDING VENDORS");
await open();
assert.match((await texts('[data-testid="vn-empty"]'))[0], /No vendor yet/);
await addVendor("Acme Panels");
await page.waitForSelector(card("acme-panels"));
assert.match((await texts(`${card("acme-panels")} [data-testid="vn-key-chip"]`))[0], /identifier: acme-panels/);
assert.match((await texts(`${card("acme-panels")} [data-testid="vn-entry"]`))[0], /your survey link\?rp=acme-panels&pid=\[PID\]/);
assert.match((await texts(`${card("acme-panels")} [data-testid="vn-status"]`))[0], /0 of 4 return links set/);
ok("a vendor is added by typing its name: it gets a unique identifier and the survey link to give it (…?rp=acme-panels&pid=[PID])");

await page.click(`${card("acme-panels")} [data-testid="vn-advanced"] > summary`);
await page.fill(`${card("acme-panels")} [data-testid="vn-idparam"]`, "rid");
await page.locator(`${card("acme-panels")} [data-testid="vn-idparam"]`).blur();
for (const [o, n] of [["complete", 1], ["screenout", 2], ["quota_full", 3], ["terminate", 4]]) await page.fill(`${url("acme-panels", o)} [data-testid="vn-url"]`, `https://acme.example/end?status=${n}&rid={{pid}}`);
assert.match((await texts(`${url("acme-panels", "complete")} [data-testid="vn-url-preview"]`))[0], /goes to https:\/\/acme\.example\/end\?status=1&rid=TEST12345/);
assert.match((await texts(`${card("acme-panels")} [data-testid="vn-entry"]`))[0], /\?rp=acme-panels&rid=\[RID\]/);
assert.match((await texts(`${card("acme-panels")} [data-testid="vn-status"]`))[0], /4 of 4 return links set/);
await page.fill(`${url("acme-panels", "terminate")} [data-testid="vn-url"]`, "http://acme.example/x?who={{respondent}}");
assert.match((await texts(`${url("acme-panels", "terminate")} [data-testid="vn-url-problem"]`))[0], /must start with https:\/\/; \{\{respondent\}\} is not a value this panel captures.*sends nobody anywhere/);
assert.match((await texts(`${card("acme-panels")} [data-testid="vn-status"]`))[0], /1 link to fix/);
await page.fill(`${url("acme-panels", "terminate")} [data-testid="vn-url"]`, "https://acme.example/end?status=4&rid={{pid}}");
ok("links typed one per way of leaving, each previewed as a respondent would get it; a link that is not https, or uses a value the vendor does not send, is refused in words");

await addVendor("Bravo");
await page.waitForSelector(card("bravo"));
await page.click(`${card("bravo")} .vn-paste > summary`);
await page.fill(`${card("bravo")} [data-testid="vn-paste"]`, "Complete: https://survey.bravo.io/r/success?uid={{uid}}&proj=771\nScreenout: https://survey.bravo.io/r/term?uid={{uid}}&proj=771\nQuota full: https://survey.bravo.io/r/overquota?uid={{uid}}&proj=771\nSecurity: https://survey.bravo.io/r/security?uid={{uid}}&proj=771");
await page.click(`${card("bravo")} [data-testid="vn-paste-read"]`);
assert.match((await texts('[data-testid="vn-note"]'))[0], /4 links read and put in their boxes below/);
assert.equal(await page.inputValue(`${url("bravo", "quota_full")} [data-testid="vn-url"]`), "https://survey.bravo.io/r/overquota?uid={{pid}}&proj=771");
assert.match((await texts(`${card("bravo")} [data-testid="vn-entry"]`))[0], /\?rp=bravo&uid=\[UID\]/);
ok("a second vendor: its four links pasted at once are told apart and filed, and the id parameter (uid) is read from them");

await addVendor("Cedar Research");
await page.waitForSelector(card("cedar-research"));
await page.click(`${card("cedar-research")} [data-testid="vn-advanced"] > summary`);
await page.fill(`${card("cedar-research")} [data-testid="vn-params"]`, "wave");
await page.locator(`${card("cedar-research")} [data-testid="vn-params"]`).blur();
await page.fill(`${url("cedar-research", "complete")} [data-testid="vn-url"]`, "https://hub.example/back?vendor_id={{vendor}}&resp={{pid}}&w={{wave}}&result={{outcome}}");
assert.match((await texts(`${url("cedar-research", "complete")} [data-testid="vn-url-preview"]`))[0], /https:\/\/hub\.example\/back\?vendor_id=cedar-research&resp=TEST12345&w=WAVE1&result=complete/);
assert.match((await texts(`${card("cedar-research")} [data-testid="vn-tokens"]`))[0], /\{\{pid\}\} the respondent’s id, \{\{vendor\}\} this vendor’s identifier \(cedar-research\), \{\{wave\}\}/);
await page.fill(`${card("cedar-research")} [data-testid="vn-key"]`, "bravo");
await page.locator(`${card("cedar-research")} [data-testid="vn-key"]`).blur();
assert.match((await texts('[data-testid="vn-note"]'))[0], /Another vendor on this study already has the identifier “bravo”/);
await page.fill(`${card("cedar-research")} [data-testid="vn-key"]`, "cedar");
await page.locator(`${card("cedar-research")} [data-testid="vn-key"]`).blur();
await page.waitForSelector(card("cedar"));
assert.match((await texts('[data-testid="vn-note"]'))[0], /Identifier changed to “cedar”.*still carries “cedar-research”/);
assert.match((await texts(`${url("cedar", "complete")} [data-testid="vn-url-preview"]`))[0], /vendor_id=cedar&resp=TEST12345/);
if (shots) await page.locator('[data-testid="vendors"]').screenshot({ path: `${shots}/vendors.png` });
ok("a third vendor with its own shape of link: the vendor's identifier and an extra value mapped into it; an identifier another vendor has is refused, a free one is taken and the link follows");

console.log("\nSTUDIO: THE TEST TABLE, AND ONE DYNAMIC RULE");
assert.match((await texts('[data-testid="vn-test-verdict"]'))[0], /3 cases where a vendor's respondent has nowhere to go: Cedar Research, screened out; Cedar Research, quota full; Cedar Research, terminated/);
assert.deepEqual(await testCell("Acme Panels", "quota_full"), ["vendor", "1", "https://acme.example/end?status=3&rid=TEST12345"]);
assert.deepEqual(await testCell("Bravo", "complete"), ["vendor", "1", "https://survey.bravo.io/r/success?uid=TEST12345&proj=771"]);
assert.deepEqual((await testCell("Cedar Research", "screenout")).slice(0, 2), ["none", "0"]);
assert.deepEqual((await testCell("No vendor", "complete")).slice(0, 2), ["none", "1"]);
assert.deepEqual((await testCell("An identifier no vendor has", "complete")).slice(0, 2), ["none", "1"]);
ok("the test table: every vendor by every way of leaving, plus nobody's respondent and an unknown identifier; Cedar's three missing links are named");
await page.click('[data-testid="xr-add"]');
const r0 = page.locator('[data-testid="xr-rule"]').first();
await r0.locator('[data-testid="xr-name"]').fill("Cedar, however they leave");
await r0.locator('[data-testid="xr-field"]').selectOption("vendor");
await r0.locator('[data-testid="xr-value-cedar"]').check();
for (const o of ["screened", "quota_full", "terminated"]) await r0.locator(`[data-testid="xr-outcome-${o}"]`).check();
await r0.locator('[data-testid="xr-outcome-complete"]').uncheck();
await r0.locator('[data-testid="xr-url"]').fill("https://hub.example/out?vendor_id={{ed.rp}}&resp={{ed.pid}}");
assert.match((await texts('[data-testid="vn-test-verdict"]'))[0], /Every vendor's respondents have a destination for every way of leaving/);
assert.deepEqual(await testCell("Cedar Research", "screenout"), ["rule", "1", "https://hub.example/out?vendor_id=cedar&resp=TEST12345"]);
if (shots) await page.locator('[data-testid="vn-test"]').screenshot({ path: `${shots}/vendor-test.png` });
ok("one redirect rule with the vendor's identifier piped in ({{ed.rp}}) covers Cedar's other ways of leaving, and the table turns green");

const final = await h.readDef();
assert.deepEqual(final.panels.map((p) => [p.label, p.key, p.idParam, p.params.map((x) => x.param), Object.keys(p.redirects).length]), [["Acme Panels", "acme-panels", "rid", [], 4], ["Bravo", "bravo", "uid", [], 4], ["Cedar Research", "cedar", "pid", ["wave"], 1]]);
assert.deepEqual(final.exitRules.map((r) => [r.outcomes, r.when]), [[["screened", "quota_full", "terminated"], rule("rp", "eq", "cedar")]]);
const captured = final.flow.filter((n) => n.type === "embedded_data").flatMap((n) => n.fields.map((f) => f.name)).sort();
assert.deepEqual(captured, ["pid", "rid", "rp", "uid", "wave"], "every value the links need is captured from the survey link");

/* ============================================================ RUNNER */
console.log("\nRUNNER: REAL RESPONDENTS THROUGH THE DEFINITION THE STUDIO MADE");
const finish = async (search, answer, quotaCounts) => {
  const pv = await openPreview(h.browser, RUNTIME, { definition: final, ...(quotaCounts ? { quotaCounts } : {}) }, { search });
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
assert.equal(await finish("?rp=acme-panels&rid=A-001", ADULT), "https://acme.example/end?status=1&rid=A-001");
assert.equal(await finish("?rp=acme-panels&rid=A-002", MINOR), "https://acme.example/end?status=2&rid=A-002");
assert.equal(await finish("?rp=acme-panels&rid=A-003", ADULT, FULL), "https://acme.example/end?status=3&rid=A-003");
ok("Acme: completed, screened out and quota full each go to Acme's own link for that, with the respondent's id");
assert.equal(await finish("?rp=bravo&uid=B-900", ADULT), "https://survey.bravo.io/r/success?uid=B-900&proj=771");
assert.equal(await finish("?rp=bravo&uid=B-901", MINOR), "https://survey.bravo.io/r/term?uid=B-901&proj=771");
assert.equal(await finish("?rp=bravo&uid=B-902", ADULT, FULL), "https://survey.bravo.io/r/overquota?uid=B-902&proj=771");
ok("Bravo: the same three, to Bravo's differently shaped links; never to Acme's");
assert.equal(await finish("?rp=cedar&pid=C-7&wave=3", ADULT), "https://hub.example/back?vendor_id=cedar&resp=C-7&w=3&result=complete");
assert.equal(await finish("?rp=cedar&pid=C-8&wave=3", MINOR), "https://hub.example/out?vendor_id=cedar&resp=C-8");
assert.equal(await finish("?rp=cedar&pid=C-9", ADULT, FULL), "https://hub.example/out?vendor_id=cedar&resp=C-9");
ok("Cedar: its own link for a complete, with the identifier and the mapped value in it; the rule's link, with the identifier piped in, for a screen-out and a full quota");
assert.equal(await finish("?rp=acme-panels&rid=A%20B%26x%3D1", ADULT), "https://acme.example/end?status=1&rid=ABx%3D1");
assert.equal(await finish("?rp=acme-panels", ADULT), "https://acme.example/end?status=1&rid=");
assert.equal(await finish("?rp=cedar&pid=a%20b", MINOR), "https://hub.example/out?vendor_id=cedar&resp=a%20b");
ok("values are cleaned and encoded into a vendor's link, and encoded into a rule's link; a missing id leaves the value empty, not the link broken");
assert.equal(await finish("?rp=nobody", ADULT), null);
assert.equal(await finish("", ADULT), null);
assert.equal(await finish("", ADULT, FULL), null);
ok("an identifier no vendor has, and no identifier at all: the fallback, no redirect, with the quota still ending the respondent when full");

/* ============================================================ removing one */
console.log("\nSTUDIO: REMOVING A VENDOR");
await open();
await expand("bravo");
await page.click(`${card("bravo")} [data-testid="vn-remove"]`);
assert.match((await texts('[data-testid="vn-note"]'))[0], /Bravo removed\. No other vendor was changed/);
const after = await h.readDef();
assert.deepEqual(after.panels.map((p) => p.key), ["acme-panels", "cedar"]);
assert.equal(JSON.stringify(after.panels), JSON.stringify(final.panels.filter((p) => p.key !== "bravo")));
ok("removing Bravo leaves Acme and Cedar exactly as they were");
assert.deepEqual(errors, [], "no console errors");
ok("no console errors on the way");

console.log(`\n${passed} checks passed`);
await h.close();
