/**
 * WEBSITE ANALYSIS THROUGH THE REAL ROUTE AND THE REAL PANEL (2026-12-31).
 * Needs the stack of README.md (Postgres, rest-standin, seed.json) and Studio on :3000 pointed at it.
 * Copy it beside seed.json and run it there:
 *   RESCRIPT_REPO=<checkout> node --experimental-strip-types --no-warnings site-analysis-e2e.mjs
 *
 *   A  the route, signed in: a private address is refused before any request is made; a name that does not exist is
 *      answered as that, with the stages; a failure is not remembered for the next press; signed out is refused
 *   B  the panel on a saved survey: the analysis of a fixture site (computed by the real `analyzeWebsite`, handed to
 *      the page in place of the route's answer, because the route rightly refuses a site on this machine) is shown —
 *      stages, colours, typeface, corners — previewed, applied, and saved in the survey; a bot check is shown as one
 *
 * NOT covered here, and not coverable without the internet: the route fetching a real public site.
 */
import pg from "pg"; import http from "node:http"; import { readFileSync } from "node:fs"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto";
/* as the other scripts of this folder: copied beside seed.json (where `pg` is installed), with RESCRIPT_REPO naming the checkout */
const REPO = (process.env.RESCRIPT_REPO ?? new URL("../../..", import.meta.url).pathname).replace(/\/$/, "");
const { chromium } = await import(`${REPO}/scripts/lib/playwright.mjs`);
const { openTab } = await import(`${REPO}/scripts/lib/nav.mjs`);
const { analyzeWebsite } = await import(`${REPO}/apps/studio/lib/brandSiteAnalysis.ts`);

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const seed = JSON.parse(readFileSync("seed.json", "utf8")); const db = new pg.Client(); await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0; const ok = (m) => { n++; console.log(`  ok  ${m}`); };

const uid = randomUUID(); const mail = `admin.${uid.slice(0, 8)}@example.test`;
const cust = (await q("select customer_id from public.surveys where id = $1", [seed.surveyId]))[0].customer_id;
await q("insert into auth.users (id, email) values ($1, $2)", [uid, mail]);
await q("insert into public.profiles (id, email, full_name, role, status, customer_id) values ($1, $2, 'Site Admin', 'platform_admin', 'active', $3) on conflict (id) do update set role = 'platform_admin', status = 'active', customer_id = $3, email = $2", [uid, mail, cust]);
const sid = (await q("insert into public.user_sessions (user_id) values ($1) returning id", [uid]))[0].id;
/* an earlier run's account may still hold the edit lock of the seeded survey (throw-away database): released, so this account can edit */
await q("delete from public.project_edit_locks where survey_id = $1", [seed.surveyId]).catch(() => {});
const scrape = async (url, cookie = true) => { const r = await fetch(`${STUDIO}/api/surveys/${seed.surveyId}/brand-scrape`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie: `rescript_session=${sid}` } : {}) }, body: JSON.stringify({ url }) }); return { status: r.status, json: await r.json().catch(() => null) }; };

/* a fixture site on this machine */
const hits = [];
const CSS = `:root{--brand:#0b6e4f}body{font-family:"Work Sans",system-ui,sans-serif}.btn{border-radius:8px;background:#0b6e4f;color:#fff}a{color:#0b6e4f}.nav{background:#0b6e4f}.badge{background:#f4a259}`;
const PAGE = `<!doctype html><html><head><title>Acme Tools — Home</title><meta property="og:site_name" content="Acme Tools"><link rel="stylesheet" href="/site.css"></head><body><h1>Tools that last</h1><p>${"Plenty of words here. ".repeat(20)}</p><a class="btn" href="/buy">Buy</a></body></html>`;
const fixture = http.createServer((req, res) => { hits.push(req.url); if (req.url === "/site.css") { res.writeHead(200, { "content-type": "text/css" }); res.end(CSS); } else if (req.url === "/guarded") { res.writeHead(403, { "content-type": "text/html", "cf-mitigated": "challenge", server: "cloudflare" }); res.end("<title>Just a moment...</title>"); } else { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); } });
await new Promise((r) => fixture.listen(0, "127.0.0.1", r));
const port = fixture.address().port;

console.log("\nA — the route");
{
  const out = await scrape("https://example.com", false);
  assert.equal(out.status, 401);
  ok("signed out: refused (401)");
  const priv = await scrape(`http://localhost:${port}/`);
  assert.equal(priv.json.ok, false);
  assert.match(priv.json.error, /isn't reachable|private network|not a public/i);
  assert.equal(hits.length, 0, "the fixture on this machine was never requested");
  ok(`a site on a private address is refused before any request is made (${priv.status}: “${priv.json.error}”)`);
  const meta = await scrape("http://169.254.169.254/latest/meta-data/");
  assert.equal(meta.json.ok, false);
  ok("the cloud metadata address is refused");
  const t0 = Date.now();
  const dns = await scrape("https://no-such-host-reslens-test.invalid/");
  assert.equal(dns.status, 200);
  assert.equal(dns.json.ok, false);
  assert.equal(dns.json.problem, "dns");
  assert.match(dns.json.error, /No website was found at that name/);
  assert.doesNotMatch(dns.json.error, /Couldn't reach that site/);
  assert.deepEqual(dns.json.stages.map((s) => `${s.key}:${s.status}`), ["validate:done", "connect:failed", "page:skipped", "styles:skipped", "analyse:skipped"]);
  assert.ok(dns.json.attempts.length >= 1 && dns.json.next.length >= 3);
  ok(`a name that does not exist: said as that, with the stages and what to do instead (${Date.now() - t0} ms)`);
  const again = await scrape("https://no-such-host-reslens-test.invalid/");
  assert.equal(again.json.problem, "dns");
  assert.ok(again.json.attempts.length >= 1, "it was tried again, not answered from memory");
  ok("a failure is not remembered: the next press tries again");
  const bad = await scrape("ftp://example.com/x");
  assert.equal(bad.status, 422);
  assert.equal(bad.json.ok, false);
  ok("an address that is not http(s) is refused as invalid (422)");
}

console.log("\nB — the panel, on a saved survey");
const good = await analyzeWebsite(`http://localhost:${port}/`, { isAddressAllowed: () => true });
const guarded = await analyzeWebsite(`http://localhost:${port}/guarded`, { isAddressAllowed: () => true, pauseMs: 1 });
assert.equal(good.ok, true, good.error); assert.equal(guarded.problem, "bot_check");
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1700, height: 1200 } });
await ctx.addCookies([{ name: "rescript_session", value: sid, url: STUDIO }]);
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
let answer = good; const asked = [];
await page.route("**/api/surveys/*/brand-scrape", async (route) => { asked.push(JSON.parse(route.request().postData() ?? "{}").url); await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) }); });
await page.goto(`${STUDIO}/studio/${seed.surveyId}?mode=studio`, { waitUntil: "load" });
await page.waitForSelector(".menubar", { timeout: 60000 });
await openTab(page, "Branding");
await page.waitForSelector('[data-testid="theme-generator"]');
assert.equal(await page.locator('[data-testid="brand-url-input"]').isDisabled(), false, "on a saved survey the box is enabled");
const T = (id) => `[data-testid="${id}"]`;
const branding = () => page.evaluate(async (id) => { const r = await fetch(`/api/surveys/${id}`); const j = await r.json(); return (j.definition ?? j.survey?.definition ?? j.draft ?? j)?.branding ?? null; }, seed.surveyId).catch(() => null);

answer = guarded;
await page.fill(T("brand-url-input"), "guarded.example");
await page.click(T("analyze-brand-url"));
await page.waitForSelector(T("theme-generator-error"));
assert.match(await page.textContent(T("theme-generator-error")), /behind a bot check.*does not try to get past one/);
assert.equal(await page.getAttribute(T("theme-generator-error"), "data-problem"), "bot_check");
const nexts = await page.$$eval(`${T("brand-url-next")} li`, (l) => l.map((x) => x.textContent));
assert.ok(nexts.some((x) => /logo/i.test(x)) && nexts.some((x) => /hex/i.test(x)) && nexts.some((x) => /PDF/i.test(x)));
assert.deepEqual(await page.$$eval(`${T("brand-url-stages")} li`, (l) => l.map((x) => `${x.dataset.stage}:${x.dataset.status}`)), ["validate:done", "connect:failed", "page:skipped", "styles:skipped", "analyse:skipped"]);
assert.equal(await page.$(T("generated-palette")), null);
ok("a bot check is shown as one, with the three other ways to bring the brand in and the stage it stopped at");

answer = good;
await page.fill(T("brand-url-input"), "acme.example");
await page.click(T("analyze-brand-url"));
await page.waitForSelector(T("generated-palette"));
assert.equal(await page.$(T("theme-generator-error")), null, "the earlier error is gone");
assert.match(await page.textContent(T("brand-url-status")), /Acme Tools: found \d brand colors? from the site's styles, and the typeface Work Sans/);
assert.ok((await page.$$eval(`${T("brand-colors-detected")} .mono`, (l) => l.map((x) => x.textContent.toLowerCase()))).includes("#0b6e4f"));
assert.deepEqual(await page.$$eval(`${T("brand-url-stages")} li`, (l) => l.map((x) => x.dataset.status)), ["done", "done", "done", "done", "done"]);
assert.match(await page.textContent(T("brand-url-extras")), /typeface, Work Sans/);
assert.match(await page.textContent(T("brand-url-extras")), /corner radius, 8px/);
assert.equal(await page.textContent(T("apply-generated-palette")), "Use this theme");
ok("a readable site: its name, colours, typeface and corners are shown with the five stages done; nothing is changed yet");
await page.uncheck(T("brand-url-use-radius"));
assert.equal(await page.textContent(T("apply-generated-palette")), "Use this theme");
await page.uncheck(T("brand-url-use-font"));
assert.equal(await page.textContent(T("apply-generated-palette")), "Use this palette", "with neither ticked it is a palette only");
await page.check(T("brand-url-use-font")); await page.check(T("brand-url-use-radius"));
ok("the typeface and the corners are each the researcher's choice");
await page.click(T("apply-generated-palette"));
await page.waitForSelector(T("generated-palette"), { state: "detached" });
await openTab(page, "JSON");
await page.waitForSelector("textarea.code");
const def = JSON.parse(await page.$eval("textarea.code", (e) => e.value));
const b = def.branding;
const [r, g, bl] = [1, 3, 5].map((i) => parseInt(b.colors.primary.slice(i, i + 2), 16));
assert.ok(g > r && g > bl, `the survey's primary colour is the site's green: ${b.colors.primary}`);
assert.match(b.typography.fontFamily, /^Work Sans, /);
assert.equal(b.layout.radius, "8px");
ok(`applied: the survey's theme now has primary ${b.colors.primary}, typeface “${b.typography.fontFamily}”, corners ${b.layout.radius}`);
assert.deepEqual(asked, ["guarded.example", "acme.example"]);
assert.deepEqual(errors, []);
ok("no page errors");

await browser.close(); fixture.close(); await db.end();
console.log(`\n${n} checks passed`);
