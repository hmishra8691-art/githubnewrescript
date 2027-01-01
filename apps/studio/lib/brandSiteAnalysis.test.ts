import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { analyzeWebsite, describeProblem, extractButtonRadius, extractFonts, extractSiteName, looksJavaScriptOnly, looksLikeBotCheck } from "./brandSiteAnalysis.ts";
import { ScrapeError, fetchHtmlSafely, orderAddresses, scrapeErrorOf } from "./brandScrapeCore.ts";
import { generatePalette, hexToRgb } from "./paletteFromImage.ts";

/**
 * WEBSITE ANALYSIS, END TO END (2026-12-31) — against fixture sites on this machine, reached BY HOST NAME
 * ("localhost"), because the fault that made every real site unreachable only happens when a name is looked up.
 * The private-address guard is switched off for the fixtures only (`isAddressAllowed`, the documented test seam).
 */
type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
const routes = new Map<string, Handler>();
let server: http.Server; let port = 0; const hits: string[] = [];
const site = (path: string) => `http://localhost:${port}${path}`;
/* 10 s for a fixture on this machine: on a shared runner a request can wait seconds for its turn, and only "/never" is meant to time out (it sets its own limit) */
const allow = { isAddressAllowed: () => true, pauseMs: 1, timeoutMs: 10_000 };
const html = (res: http.ServerResponse, body: string, status = 200, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers }); res.end(body); };

const STATIC = `<!doctype html><html><head><title>Acme Tools — Home</title><meta property="og:site_name" content="Acme Tools">
<link rel="icon" href="/favicon.png"><link rel="stylesheet" href="/static/site.css"><link href="https://fonts.googleapis.com/css2?family=Work+Sans:wght@400;600&family=Lora&display=swap" rel="stylesheet"></head>
<body><header class="nav"><img class="logo" alt="Acme logo" src="/logo.svg"></header><h1>Tools that last</h1><p>${"Plenty of words on this page. ".repeat(20)}</p><a class="btn btn-primary" href="/buy">Buy</a></body></html>`;
const STATIC_CSS = `:root{--brand:#0b6e4f;--accent:#f4a259}body{font-family:"Work Sans",system-ui,sans-serif;color:#1c1c1c;background:#fff}h1,h2{font-family:Lora,Georgia,serif}
.btn{border-radius:8px;padding:10px 16px}.btn-primary{background:#0b6e4f;color:#fff;border-radius:8px}a{color:#0b6e4f}.nav{background:#0b6e4f}.badge{background:#f4a259}button{border-radius:8px}`;
const SPA = `<!doctype html><html><head><title>Orbit</title><meta name="viewport" content="width=device-width"><link rel="manifest" href="/manifest.webmanifest"><link rel="preload" as="style" href="/assets/app.3f9a.css"><script type="module" src="/assets/app.js"></script></head><body><div id="root"></div></body></html>`;
const SPA_CSS = `.button{background:#5b21b6;border-radius:999px;color:#fff}.link{color:#5b21b6}.hero{background:#5b21b6}body{font:400 16px/1.5 "DM Sans",sans-serif}`;
const SPA_EMPTY = `<!doctype html><html><head><title>Shell</title><script src="/bundle.js"></script></head><body><div id="app"></div></body></html>`;

before(async () => {
  routes.set("/static", (_q, r) => html(r, STATIC));
  routes.set("/static/site.css", (_q, r) => { r.writeHead(200, { "content-type": "text/css" }); r.end(STATIC_CSS); });
  routes.set("/spa", (_q, r) => html(r, SPA));
  routes.set("/assets/app.3f9a.css", (_q, r) => { r.writeHead(200, { "content-type": "text/css" }); r.end(SPA_CSS); });
  routes.set("/manifest.webmanifest", (_q, r) => { r.writeHead(200, { "content-type": "application/manifest+json" }); r.end(JSON.stringify({ name: "Orbit Analytics", short_name: "Orbit", theme_color: "#5B21B6", background_color: "#ffffff" })); });
  routes.set("/spa-empty", (_q, r) => html(r, SPA_EMPTY));
  routes.set("/spa-manifest-only", (_q, r) => html(r, SPA_EMPTY.replace("<title>Shell</title>", `<title>Shell</title><link rel="manifest" href="/manifest.webmanifest">`)));
  routes.set("/hop1", (_q, r) => { r.writeHead(301, { location: "/hop2" }); r.end(); });
  routes.set("/hop2", (_q, r) => { r.writeHead(302, { location: `http://localhost:${port}/static` }); r.end(); });
  routes.set("/loop", (_q, r) => { r.writeHead(302, { location: "/loop" }); r.end(); });
  routes.set("/gzip", (_q, r) => { r.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }); r.end(zlib.gzipSync(STATIC)); });
  routes.set("/br", (_q, r) => { r.writeHead(200, { "content-type": "text/html", "content-encoding": "br" }); r.end(zlib.brotliCompressSync(STATIC)); });
  routes.set("/slow", (_q, r) => { setTimeout(() => html(r, STATIC), 700); });
  routes.set("/never", () => { /* never answers */ });
  routes.set("/cloudflare", (_q, r) => html(r, `<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>Enable JavaScript and cookies to continue</body></html>`, 403, { server: "cloudflare", "cf-mitigated": "challenge" }));
  routes.set("/challenge-200", (_q, r) => html(r, `<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing the site.</body></html>`));
  routes.set("/login", (_q, r) => html(r, "<h1>Sign in</h1>", 401, { "www-authenticate": 'Basic realm="staff"' }));
  routes.set("/missing", (_q, r) => html(r, "<h1>Not found</h1>", 404));
  routes.set("/down", (_q, r) => html(r, "<h1>Bad gateway</h1>", 502));
  /* answers only a request that looks like a browser's: the second attempt's headers */
  routes.set("/picky", (q, r) => (q.headers["upgrade-insecure-requests"] === "1" ? html(r, STATIC) : html(r, "<h1>Forbidden</h1>", 403)));
  let flaky = 0;
  routes.set("/flaky", (_q, r) => (++flaky === 1 ? html(r, "<h1>Busy</h1>", 503) : html(r, STATIC)));
  routes.set("/pdf", (_q, r) => { r.writeHead(200, { "content-type": "application/pdf" }); r.end("%PDF-1.4"); });
  routes.set("/huge", (_q, r) => html(r, `<html><body>${"x".repeat(2_200_000)}</body></html>`));
  routes.set("/bomb", (_q, r) => { r.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }); r.end(zlib.gzipSync(Buffer.alloc(8_000_000, 0x61))); });
  routes.set("/grey", (_q, r) => html(r, `<html><head><title>Plain</title><style>body{color:#222;background:#fff}a{color:#555}</style></head><body><p>${"words ".repeat(80)}</p></body></html>`));
  server = http.createServer((req, res) => { const path = (req.url ?? "/").split("?")[0]; hits.push(path); const h = routes.get(path); if (h) h(req, res); else html(res, "nf", 404); });
  /* every local address, IPv4 and IPv6: "localhost" may name either or both, depending on the machine */
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as { port: number }).port;
});
after(() => { server.closeAllConnections?.(); server.close(); });

test("THE FAULT: a site named by host name is fetched (it failed with ERR_INVALID_IP_ADDRESS before a byte was sent)", async () => {
  const p = await fetchHtmlSafely(site("/static"), { isAddressAllowed: () => true });
  assert.match(p.html, /Tools that last/);
});

test("a static site: colours from its stylesheet, its typefaces, its button corners, its name and logo — and a theme from them", async () => {
  const r = await analyzeWebsite(site("/static"), allow);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.source, "css");
  assert.equal(r.seeds[0].hex.toLowerCase(), "#0b6e4f", "the colour the site uses for its buttons, links and header leads");
  assert.ok(r.seeds.some((s) => s.hex.toLowerCase() === "#f4a259"), "the accent is found too");
  assert.deepEqual(r.fonts.slice(0, 2), ["Work Sans", "Lora"]);
  assert.equal(r.radiusPx, 8);
  assert.equal(r.siteName, "Acme Tools");
  assert.match(r.logoUrl ?? "", /logo\.svg|favicon\.png/);
  assert.deepEqual(r.stages.map((s) => [s.key, s.status]), [["validate", "done"], ["connect", "done"], ["page", "done"], ["styles", "done"], ["analyse", "done"]]);
  assert.match(r.stages[3].detail, /1 of 1 stylesheet read/);
  /* the theme is generated from THIS site's colours: the same generator the panel calls, and its primary is the site's green, not a default */
  const palette = generatePalette(r.seeds.map((s) => hexToRgb(s.hex)!).filter(Boolean));
  const [pr, pg, pb] = [1, 3, 5].map((i) => parseInt(palette.primary.slice(i, i + 2), 16));
  assert.ok(pg > pr && pg > pb, `the generated primary is a green: ${palette.primary}`);
  assert.notEqual(palette.primary.toLowerCase(), "#2563eb", "not the generator's default blue");
});

test("a site drawn by JavaScript is read through the files it ships: preloaded stylesheet and web app manifest", async () => {
  const r = await analyzeWebsite(site("/spa"), allow);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.seeds[0].hex.toLowerCase(), "#5b21b6");
  /* its manifest alone is enough when it ships no stylesheet at all */
  const m = await analyzeWebsite(site("/spa-manifest-only"), allow);
  assert.equal(m.ok, true, m.error);
  assert.equal(m.source, "manifest");
  assert.equal(m.seeds[0].hex.toLowerCase(), "#5b21b6");
  assert.equal(r.siteName, "Orbit");
  assert.deepEqual(r.fonts, ["DM Sans"]);
  assert.equal(r.radiusPx, 28, "a pill is capped at the largest radius the survey's buttons take");
  assert.match(r.stages[2].detail, /drawn by JavaScript/);
  assert.match(r.stages[3].detail, /web app manifest read/);
});

test("a JavaScript-only page that ships no colours says so — it was reached, and that is not 'couldn't reach'", async () => {
  const r = await analyzeWebsite(site("/spa-empty"), allow);
  assert.equal(r.ok, false);
  assert.equal(r.problem, "javascript_only");
  assert.match(r.error ?? "", /was reached.*drawn by JavaScript.*does not run a page's scripts/);
  assert.equal(r.stages.find((s) => s.key === "connect")!.status, "done");
  assert.equal(r.stages.find((s) => s.key === "analyse")!.status, "failed");
  assert.ok((r.next ?? []).length >= 3);
});

test("redirects are followed and the address the site ends on is reported; a loop is named", async () => {
  const r = await analyzeWebsite(site("/hop1"), allow);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.finalUrl, site("/static"));
  assert.match(r.stages[1].detail, /leads to/);
  const loop = await analyzeWebsite(site("/loop"), allow);
  assert.equal(loop.problem, "redirects");
  assert.match(loop.error ?? "", /redirects more than five times/);
});

test("compressed pages are read (gzip, brotli); a small file that unpacks past the limit is refused, not swallowed", async () => {
  for (const p of ["/gzip", "/br"]) { const r = await analyzeWebsite(site(p), allow); assert.equal(r.ok, true, `${p}: ${r.error}`); assert.equal(r.seeds[0].hex.toLowerCase(), "#0b6e4f"); }
  const bomb = await analyzeWebsite(site("/bomb"), allow);
  assert.equal(bomb.problem, "too_large");
  assert.equal((await analyzeWebsite(site("/huge"), allow)).problem, "too_large");
});

test("a slow site is waited for; one that never answers is a timeout, said as one", async () => {
  const slow = await analyzeWebsite(site("/slow"), allow);
  assert.equal(slow.ok, true, slow.error);
  const never = await analyzeWebsite(site("/never"), { ...allow, timeoutMs: 400 });
  assert.equal(never.problem, "timeout");
  assert.match(never.error ?? "", /did not answer within the time allowed/);
});

test("a name with two addresses: the second is used when the first cannot be connected to, and when both fail the FIRST failure is reported", async () => {
  /* the fixture is reachable on 127.0.0.1; 127.0.0.2 port-for-port has nothing listening on most machines, and a made-up closed port stands in where it does */
  const only4 = http.createServer((q, r) => { if (q.url === "/never") return; r.writeHead(200, { "content-type": "text/html" }); r.end(STATIC); });
  await new Promise<void>((r) => only4.listen(0, "127.0.0.1", r));
  const p4 = (only4.address() as { port: number }).port;
  try {
    /* ::1 first: nothing listens there on this port (refused), or the machine has no IPv6 at all (the connect throws) — either way the next address answers */
    const viaSecond = await fetchHtmlSafely(`http://two-addresses.test:${p4}/`, { isAddressAllowed: () => true, addresses: ["::1", "127.0.0.1"], timeoutMs: 5_000 });
    assert.match(viaSecond.html, /Tools that last/);
    /* 127.0.0.1 first never answers (timeout); ::1 is refused: the report is the timeout, not the refusal */
    await assert.rejects(fetchHtmlSafely(`http://two-addresses.test:${p4}/never`, { isAddressAllowed: () => true, addresses: ["127.0.0.1", "::1"], timeoutMs: 400 }), (e: unknown) => { assert.ok(e instanceof ScrapeError); assert.equal((e as ScrapeError).code, "timeout", (e as ScrapeError).message); return true; });
    /* the seam needs the other seam: without isAddressAllowed it is ignored, and the made-up name is looked up (and does not exist) */
    await assert.rejects(fetchHtmlSafely(`http://two-addresses-reslens.invalid:${p4}/`, { addresses: ["127.0.0.1"], timeoutMs: 5_000 }), (e: unknown) => { assert.ok(e instanceof ScrapeError); assert.notEqual((e as ScrapeError).code, "timeout"); return true; });
  } finally { only4.closeAllConnections?.(); only4.close(); }
});

test("a bot check is named and not attempted again; a 200 that is only the check is recognised too", async () => {
  const before2 = hits.filter((h) => h === "/cloudflare").length;
  const r = await analyzeWebsite(site("/cloudflare"), allow);
  assert.equal(r.problem, "bot_check");
  assert.match(r.error ?? "", /behind a bot check.*does not try to get past one/);
  assert.equal(hits.filter((h) => h === "/cloudflare").length - before2, 1, "one request: a challenge is not retried with other headers");
  assert.ok((r.next ?? []).some((n) => /logo/i.test(n)) && (r.next ?? []).some((n) => /hex/i.test(n)));
  const c200 = await analyzeWebsite(site("/challenge-200"), allow);
  assert.equal(c200.problem, "bot_check");
  assert.equal(c200.stages.find((s) => s.key === "page")!.status, "failed");
});

test("a sign-in wall, a missing page and a site that is down are each said as what they are", async () => {
  const login = await analyzeWebsite(site("/login"), allow);
  assert.equal(login.problem, "sign_in"); assert.match(login.error ?? "", /needs a sign-in/);
  const missing = await analyzeWebsite(site("/missing"), allow);
  assert.equal(missing.problem, "not_found"); assert.match(missing.error ?? "", /no page at that address \(404\)/);
  const down = await analyzeWebsite(site("/down"), allow);
  assert.equal(down.problem, "server_error");
  assert.equal(down.attempts.length, 2, "a 5xx is tried once more before giving up");
  for (const r of [login, missing, down]) assert.doesNotMatch(r.error ?? "", /Couldn't reach that site/);
});

test("another way round: a server that refuses the first request answers the second, and a busy one answers the retry", async () => {
  const picky = await analyzeWebsite(site("/picky"), allow);
  assert.equal(picky.ok, true, picky.error);
  assert.deepEqual(picky.attempts.map((a) => a.outcome), ["answered 403", "answered"]);
  assert.match(picky.stages[1].detail, /attempt 2/);
  const flaky = await analyzeWebsite(site("/flaky"), allow);
  assert.equal(flaky.ok, true, flaky.error);
  assert.equal(flaky.attempts.length, 2);
});

test("a name that does not exist, a closed port, a file and a private address", async () => {
  /* .invalid is reserved never to exist (RFC 2606) */
  const dns = await analyzeWebsite("https://no-such-host-reslens-test.invalid/", { pauseMs: 1, timeoutMs: 10_000 });
  assert.equal(dns.ok, false);
  assert.equal(dns.problem, "dns", `${dns.problem}: ${dns.error}`); assert.match(dns.error ?? "", /No website was found at that name/);
  assert.ok(dns.attempts.length >= 1);
  /* a port nothing listens on: the one a server of this test held a moment ago */
  const gone = http.createServer(() => {}); await new Promise<void>((r) => gone.listen(0, r));
  const closedPort = (gone.address() as { port: number }).port; await new Promise<void>((r) => gone.close(() => r()));
  const closed = await analyzeWebsite(`http://localhost:${closedPort}/`, allow);
  assert.equal(closed.ok, false);
  assert.ok(closed.problem === "refused" || closed.problem === "network" || closed.problem === "timeout", String(closed.problem));
  const pdf = await analyzeWebsite(site("/pdf"), allow);
  assert.equal(pdf.problem, "not_html"); assert.match(pdf.error ?? "", /a file, not a web page: application\/pdf/);
  /* the real guard, no seam: a fixture on this machine is a private address and is refused before any request */
  const n = hits.length;
  const priv = await analyzeWebsite(site("/static"));
  assert.equal(priv.problem, "blocked_address");
  assert.equal(hits.length, n, "nothing was requested");
  assert.equal((await analyzeWebsite("http://169.254.169.254/latest/meta-data/")).problem, "blocked_address");
  assert.equal((await analyzeWebsite("ftp://example.com/")).problem, "invalid");
  assert.equal((await analyzeWebsite("")).problem, "invalid");
});

test("a page with only neutrals says no colour was found, with the alternatives", async () => {
  const r = await analyzeWebsite(site("/grey"), allow);
  assert.equal(r.ok, false); assert.equal(r.problem, "no_colours");
  assert.match(r.error ?? "", /was reached, but its styles state no usable brand colour/);
});

test("a name with both kinds of address is connected to over IPv4 first, whatever order the resolver gave", () => {
  assert.deepEqual(orderAddresses([{ address: "2607:f8b0:4004:c07::8a", family: 6 }, { address: "142.250.31.100", family: 4 }, { address: "2607:f8b0:4004:c07::65", family: 6 }, { address: "142.250.31.101", family: 4 }, { address: "142.250.31.100", family: 4 }]), ["142.250.31.100", "142.250.31.101", "2607:f8b0:4004:c07::8a", "2607:f8b0:4004:c07::65"]);
});

test("the readers: fonts, corners, names, shells, checks", () => {
  assert.deepEqual(extractFonts(`<link href="https://fonts.googleapis.com/css?family=Open+Sans:400,700|Merriweather" rel="stylesheet">`, ""), ["Open Sans", "Merriweather"]);
  assert.deepEqual(extractFonts("", `body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}.i{font-family:"Font Awesome 6 Free"}`), [], "system stacks and icon fonts are not a brand typeface");
  assert.deepEqual(extractFonts("", `body{font:italic 400 15px/1.4 "IBM Plex Sans", Arial}`), ["IBM Plex Sans"]);
  assert.equal(extractButtonRadius(".card{border-radius:20px}.btn{border-radius:.25rem}"), 4);
  assert.equal(extractButtonRadius(".card{border-radius:20px}"), null);
  assert.equal(extractSiteName("<title>Home | Northwind Traders</title>"), "Northwind Traders");
  assert.equal(looksJavaScriptOnly(STATIC), false);
  assert.equal(looksJavaScriptOnly(SPA_EMPTY), true);
  assert.equal(looksLikeBotCheck(403, {}, "<h1>Forbidden</h1>"), false, "a plain 403 is not called a bot check");
  assert.equal(looksLikeBotCheck(503, { server: "cloudflare" }, "<title>Just a moment...</title>"), true);
  assert.equal(describeProblem(scrapeErrorOf(Object.assign(new Error("self-signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }))).problem, "tls");
  assert.equal(describeProblem(scrapeErrorOf(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).problem, "refused");
  assert.equal(describeProblem(new ScrapeError("status", "429", { status: 429 })).problem, "rate_limited");
});
