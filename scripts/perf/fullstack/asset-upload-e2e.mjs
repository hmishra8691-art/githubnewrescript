/**
 * AN IMAGE INTO THE LIBRARY WHEN THE BROWSER CANNOT REACH THE STORE (2027-01-01).
 *
 * The production fault: the Studio moved to a new address, the bucket's CORS policy still listed the old one, and
 * every image upload failed — the browser refused to send, and the confirmation reported the object missing. Here
 * the Studio runs with MEDIA_STORAGE=memory, whose signed addresses point at a port nothing listens on, which is
 * what that looks like from a browser. Needs the stack of README.md (Postgres, rest-standin, seed.json) and Studio
 * on :3000 started with  MEDIA_STORAGE=memory MEDIA_ALLOW_MEMORY_STORAGE=1 .
 *
 *   A  the routes, with the product's own uploader: a PNG is carried by the Studio (ticket → store unreachable →
 *      relay → confirm), listed in the library and served back only to a signed-in member; a file that only claims
 *      to be an image is refused in words and nothing is stored; signed out, and another upload's id, are refused
 *   B  the Assets panel in a browser: choose a file, see progress, a stated success and the tile; a refused file
 *      shows its reason and a "Try again"
 *
 *   RESCRIPT_REPO=<checkout> node asset-upload-e2e.mjs      (copied beside seed.json, as the others)
 *
 * NOT covered: a real Cloudflare R2 bucket and its CORS policy (`scripts/r2-check.mjs` checks those, with keys).
 */
import pg from "pg"; import zlib from "node:zlib"; import { readFileSync } from "node:fs"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto";
const REPO = (process.env.RESCRIPT_REPO ?? new URL("../../..", import.meta.url).pathname).replace(/\/$/, "");
const { chromium } = await import(`${REPO}/scripts/lib/playwright.mjs`);
const { openTab } = await import(`${REPO}/scripts/lib/nav.mjs`);
const { RecordingUploader, forgetUnreachableStores } = await import(`${REPO}/packages/storage/dist/uploader.js`);
const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const seed = JSON.parse(readFileSync("seed.json", "utf8")); const db = new pg.Client(); await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0; const ok = (m) => { n++; console.log(`  ok  ${m}`); };

const uid = randomUUID(); const mail = `assets.${uid.slice(0, 8)}@example.test`;
const cust = (await q("select customer_id from public.surveys where id = $1", [seed.surveyId]))[0].customer_id;
await q("insert into auth.users (id, email) values ($1, $2)", [uid, mail]);
await q("insert into public.profiles (id, email, full_name, role, status, customer_id) values ($1, $2, 'Asset Admin', 'platform_admin', 'active', $3) on conflict (id) do update set role = 'platform_admin', status = 'active', customer_id = $3, email = $2", [uid, mail, cust]);
const sid = (await q("insert into public.user_sessions (user_id) values ($1) returning id", [uid]))[0].id;
await q("delete from public.project_edit_locks where survey_id = $1", [seed.surveyId]).catch(() => {});

function png(w, h, salt = 0) {
  const crcT = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = (x * 7 + y * 3 + salt) & 255; raw[i + 1] = (x ^ y) & 255; raw[i + 2] = (y * 5 + salt) & 255; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}
const salt = Math.floor(Math.random() * 250);   // a different picture each run: the library reuses an identical file
const api = (path) => `/api/surveys/${seed.surveyId}/media${path}`;
const ENDPOINTS = { begin: api("/ticket"), parts: api("/parts"), complete: api("/confirm"), relay: api("/relay") };
/* the product's uploader, as a signed-in browser on the Studio's own address; `log` records where each request went */
const uploaderFor = (cookie, log) => (bytes, name, type) => new RecordingUploader({
  endpoints: ENDPOINTS, mimeType: type, estimatedBytes: bytes.length, beginExtra: { kind: "survey_asset", fileName: name }, onState: () => {},
  fetchImpl: async (url, init = {}) => {
    const own = String(url).startsWith("/");
    log.push(own ? String(url).split("/").pop() : "store");
    return fetch(own ? STUDIO + url : url, { ...init, ...(init.body instanceof Blob ? { duplex: "half" } : {}), headers: { ...(init.headers ?? {}), ...(own && cookie ? { cookie: `rescript_session=${sid}`, origin: STUDIO } : {}) } });
  },
});
const send = async (make, bytes, name, type) => { const up = make(bytes, name, type); await up.begin(); up.push(new Blob([bytes], { type })); return up.finish(0); };

/* the Studio is opened first: editing (and so uploading) needs the project's edit lock, which the open page holds */
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
await ctx.addCookies([{ name: "rescript_session", value: sid, url: STUDIO }]);
const page = await ctx.newPage();
const calls = [];
page.on("requestfinished", (r) => { const u = new URL(r.url()); if (/\/media\/(ticket|relay|confirm)$/.test(u.pathname)) calls.push(u.pathname.split("/").pop()); });
await page.goto(`${STUDIO}/studio/${seed.surveyId}?mode=studio`, { waitUntil: "load" });
for (let i = 0; i < 40 && !(await q("select 1 from public.project_edit_locks where survey_id = $1", [seed.surveyId])).length; i++) await new Promise((r) => setTimeout(r, 250));

console.log("\nA — the routes, with the product's uploader");
{
  forgetUnreachableStores();
  const log = []; const make = uploaderFor(true, log);
  const photo = png(640, 480, salt);
  const t0 = Date.now();
  const out = await send(make, photo, "packshot.png", "image/png");
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(log, ["ticket", "store", "relay", "confirm"]);
  ok(`a PNG reaches the library although the store cannot be reached from the browser: ticket → store (no answer) → relay → confirm, ${Date.now() - t0} ms`);
  const row = (await q("select status, bytes, mime_type, kind, error from public.media_objects where id = $1", [out.mediaId]))[0];
  assert.deepEqual([row.status, Number(row.bytes), row.mime_type, row.kind, row.error], ["stored", photo.length, "image/png", "survey_asset", null]);
  ok("the row is `stored` with the file's real size, set by the confirmation asking the store");
  const list = await (await fetch(STUDIO + api(""), { headers: { cookie: `rescript_session=${sid}` } })).json();
  assert.ok((list.assets ?? list).some((a) => a.id === out.mediaId), "listed in the library");
  const url = out.reply.video.url;
  const mine = await fetch(STUDIO + url, { redirect: "manual", headers: { cookie: `rescript_session=${sid}` } });
  const anon = await fetch(STUDIO + url, { redirect: "manual" });
  assert.ok([302, 303, 307, 308].includes(mine.status), `signed in: ${mine.status}`);
  assert.ok(anon.status === 401 || anon.status === 403 || anon.status === 404 || /\/login/.test(anon.headers.get("location") ?? ""), `signed out: ${anon.status}`);
  ok(`it is listed in the library and served to a signed-in member (${mine.status} to a signed address), not to a stranger (${anon.status})`);

  const log2 = [];
  const exe = Buffer.alloc(2048); exe.write("MZ");   // a program named like a picture
  const bad = await send(uploaderFor(true, log2), exe, "logo.png", "image/png");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /^The file is not an image/);
  assert.doesNotMatch(bad.error, /Try the upload again/);
  assert.equal(log2.filter((x) => x === "relay").length, 1, "refused once, not retried");
  const badRow = (await q("select status from public.media_objects where original_filename = 'logo.png' and survey_id = $1 order by created_at desc limit 1", [seed.surveyId]))[0];
  assert.notEqual(badRow?.status, "stored");
  ok(`a file that only claims to be an image is refused in words and never stored (“${bad.error.slice(0, 60)}…”)`);

  const raw = await fetch(STUDIO + api("/relay"), { method: "POST", headers: { "content-type": "application/octet-stream", "x-upload-context": encodeURIComponent(JSON.stringify({ mediaId: out.mediaId })) }, body: photo });
  assert.ok(raw.status === 401 || raw.status === 403, `signed out: ${raw.status}`);
  const stray = await fetch(STUDIO + api("/relay"), { method: "POST", headers: { cookie: `rescript_session=${sid}`, origin: STUDIO, "content-type": "application/octet-stream", "x-upload-context": encodeURIComponent(JSON.stringify({ mediaId: randomUUID() })) }, body: photo });
  assert.equal(stray.status, 404);
  const big = await fetch(STUDIO + api("/relay"), { method: "POST", headers: { cookie: `rescript_session=${sid}`, origin: STUDIO, "content-type": "application/octet-stream", "x-upload-context": encodeURIComponent(JSON.stringify({ mediaId: out.mediaId })) }, body: Buffer.alloc(4 * 1024 * 1024 + 1) });
  assert.equal(big.status, 413);
  ok(`the relay refuses a caller who is signed out (${raw.status}), an upload that is not this survey's (404) and a body over 4 MB (413)`);
}

console.log("\nB — the Assets panel");
{
  await openTab(page, "Assets");
  await page.waitForSelector('[data-testid="assets-panel"]');
  const before = await page.locator('[data-testid="assets-panel"] img').count();
  await page.setInputFiles('[data-testid="assets-file"]', { name: "hero.png", mimeType: "image/png", buffer: png(800, 500, salt + 1) });
  await page.waitForSelector('[data-testid="assets-notice"]', { timeout: 30000 });
  assert.match(await page.textContent('[data-testid="assets-notice"]'), /1 file uploaded/);
  assert.deepEqual([...new Set(calls)], ["ticket", "relay", "confirm"]);
  assert.equal(await page.locator('[data-testid="assets-error"]').count(), 0);
  assert.ok(await page.getByText("hero.png").count() >= 1 || await page.getByText("hero").count() >= 1);
  ok(`choosing an image in the panel: carried by the Studio (${[...new Set(calls)].join(" → ")}), “1 file uploaded.”, and its tile is in the library (${before} images before)`);
  await page.setInputFiles('[data-testid="assets-file"]', { name: "fake.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(3000, salt)]) });
  await page.waitForSelector('[data-testid="assets-error"]', { timeout: 30000 });
  assert.match(await page.textContent('[data-testid="assets-error"]'), /fake\.png: .*not an image/);
  assert.equal(await page.locator('[data-testid="assets-retry"]').count(), 1);
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('[data-testid="assets-error"]').count(), 1, "the message is still there after the library re-reads");
  ok("a refused file shows its name and the reason, keeps showing them after the list reloads, and offers Try again");
  await browser.close();
}
await db.end();
console.log(`\n${n} checks passed`);
