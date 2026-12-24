/**
 * THE PLACE SURVIVES A REFRESH — browser checks on the Studio sandbox.
 *
 * The Studio's tool and the view inside it are kept in the address. Each check goes somewhere, reloads the page (or
 * uses Back / Forward, or opens the address directly) and looks at where it landed.
 *
 * The sandbox has no server-side project, so what a bare project address opens (the last place, by cookie) is
 * covered by the unit tests of lib/nav/place.ts, not here.
 *
 *   node scripts/nav-persistence-test.mjs      (Studio on :3000)
 */
import { chromium } from "./lib/playwright.mjs";
import assert from "node:assert/strict";
import { openTab } from "./lib/nav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { console.log("  ok  ", m); passed++; };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource|net::ERR|status of (401|402|404|413|501|502|503|504)/.test(m.text())) errors.push(m.text()); });
const query = () => new URL(page.url()).search;
const ready = () => page.waitForSelector(".menubar");
const reload = async () => { await page.reload({ waitUntil: "load" }); await ready(); };
const crumb = () => page.$eval(".menubar", (e) => e.innerText.replace(/\s+/g, " "));

await page.goto(`${STUDIO}/sandbox`, { waitUntil: "load" });
await ready();
assert.equal(query(), "");
await page.waitForSelector('[data-testid="quota-dashboard"]', { state: "detached" });

await openTab(page, "Quotas");
await page.waitForSelector('[data-testid="quota-dashboard"]');
assert.equal(query(), "?tab=quotas");
await reload();
await page.waitForSelector('[data-testid="quota-dashboard"]');
assert.equal(query(), "?tab=quotas");
ok("Programming → Quotas, refresh: still Quotas (it used to return to Questions)");

await page.click('[data-testid="quota-open-logic"]');
await page.waitForSelector('[data-testid="quota-logic-mode"]');
assert.equal(query(), "?tab=quotas&sub=logic");
await reload();
await page.waitForSelector('[data-testid="quota-logic-mode"]');
ok("the view inside a tool is kept too: the Quota Logic Builder is still open after a refresh (?tab=quotas&sub=logic)");
await page.click('[data-testid="quota-back-to-dashboard"]');
await page.waitForSelector('[data-testid="quota-dashboard"]');
assert.equal(query(), "?tab=quotas", "back on the first view, the address is plain again");

await openTab(page, "Vendors & Redirects");
await page.waitForSelector('[data-testid="exit-rules"]');
assert.equal(query(), "?tab=exits");
await openTab(page, "Study design");
assert.equal(query(), "?tab=studydesign");
await reload();
assert.equal(query(), "?tab=studydesign");
assert.equal(await page.$('[data-testid="exit-rules"]'), null);
ok("Research tools → Study design, refresh: still Study design");

await page.goBack(); await page.waitForSelector('[data-testid="exit-rules"]');
assert.equal(query(), "?tab=exits");
await page.goBack(); await page.waitForSelector('[data-testid="quota-dashboard"]');
assert.equal(query(), "?tab=quotas");
await page.goForward(); await page.waitForSelector('[data-testid="exit-rules"]');
await page.goForward(); await page.waitForSelector('[data-testid="exit-rules"]', { state: "detached" });
assert.equal(query(), "?tab=studydesign");
ok("Back and Forward step through the tools visited, each one shown as the address says");

await openTab(page, "Quotas");
await page.click('[data-testid="quota-open-logic"]');
await openTab(page, "Variables");
assert.equal(query(), "?tab=variables", "choosing another tool drops the old tool's view from the address");
await page.goBack(); await page.waitForSelector('[data-testid="quota-logic-mode"]');
ok("a tool's view does not leak into the next tool, and Back returns to the view that was open");

await page.goto(`${STUDIO}/sandbox?tab=exits`, { waitUntil: "load" }); await ready();
await page.waitForSelector('[data-testid="exit-rules"]');
await page.goto(`${STUDIO}/sandbox?tab=quotas&sub=logic`, { waitUntil: "load" }); await ready();
await page.waitForSelector('[data-testid="quota-logic-mode"]');
await page.goto(`${STUDIO}/sandbox?tab=nonsense&sub=zzz`, { waitUntil: "load" }); await ready();
assert.equal(await page.$('[data-testid="quota-dashboard"]'), null);
assert.match(await crumb(), /Programming/);
ok("an address opened directly lands on that tool and view; one that names nothing known opens Questions, without an error");

await page.goto(`${STUDIO}/sandbox?tab=quotas&mode=studio`, { waitUntil: "load" }); await ready();
await openTab(page, "Variables");
assert.match(query(), /tab=variables/); assert.match(query(), /mode=studio/);
ok("the working mode in the address is kept when the tool changes");

assert.deepEqual(errors, []);
ok("no console errors and no page errors");
console.log(`\n${passed} checks passed`);
await browser.close();
