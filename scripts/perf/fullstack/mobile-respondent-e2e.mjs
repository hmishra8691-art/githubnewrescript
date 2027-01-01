/**
 * A RESPONDENT ON A PHONE, THROUGH A REAL LIVE LINK, INTO A REAL DATABASE (2027-01-01).
 *
 * Not the preview: a published survey at /s/<client>/<study>, opened in a 390 × 844 touch browser, answered page
 * by page — a choice, a ten-point scale with labelled points, a Likert grid and a semantic differential, a required
 * text field, an image upload — with a step back, a rotation to landscape and back, a validation error, a refused
 * file, and the end page. Then the database is read: the response is complete and every answer is the one tapped.
 *
 * THE STORE IS DELIBERATELY UNREACHABLE FROM THE BROWSER. The runtime runs with MEDIA_STORAGE=memory, whose signed
 * addresses point at a port nothing listens on — which is exactly what a browser sees when a bucket's CORS policy
 * does not list the page's address (the production fault of 1 January 2027). The image must still arrive: the
 * runtime carries it (`/api/session/media/relay`), and the confirmation asks the store.
 *
 * Needs the stack of this folder's README, with the runtime started as:
 *   MEDIA_STORAGE=memory MEDIA_ALLOW_MEMORY_STORAGE=1 SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=local \
 *     RUNTIME_RATE_LIMIT=off npx next start -p 3001
 *
 *   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=… RESCRIPT_REPO=/path/to/checkout RUNTIME_URL=http://localhost:3001 \
 *     node mobile-respondent-e2e.mjs [--shots dir]
 *
 * Creates a workspace of its own on every run (`mobileco-<time>`; a workspace with recorded usage cannot be
 * deleted, by design). Never run it against a database that holds real data.
 */
import pg from "pg";
import zlib from "node:zlib";
import { mkdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
const REPO = process.env.RESCRIPT_REPO ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const imp = (p) => import(pathToFileURL(resolve(REPO, p)).href);
const { chromium } = await imp("scripts/lib/playwright.mjs");
const { SurveyDefinition, QUESTION_VARIANTS } = await imp("packages/schema/dist/index.js");
const E = await imp("packages/engine/dist/index.js");
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const SHOTS = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0, passed = 0;
const ok = (name, cond, detail = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`); if (cond) passed++; else failed++; };

/* ---------------------------------------------------------------- the survey */
let n = 0; const ids = (p) => `${p}_${++n}`;
const make = (variant, id, text, patch = {}) => {
  const v = QUESTION_VARIANTS.find((x) => x.id === variant);
  const q = E.withStarterOptions(E.createQuestionFromVariant(v, { code: id.toUpperCase(), variableName: id.toUpperCase() }, ids), ids);
  return { ...q, id, text, ...patch, settings: { ...q.settings, ...(patch.settings ?? {}) } };
};
const qs = [
  make("single_select.radio", "q_choice", "Which of these do you use most often?", { required: true }),
  make("single_select.likelihood", "q_scale", "How likely are you to recommend it to a friend or colleague?", { required: true,
    settings: { minValue: 1, maxValue: 10, npsLeftLabel: "Not at all likely", npsRightLabel: "Extremely likely", scalePointLabels: { 5: "Somewhat likely" } } }),
  make("matrix.likert", "q_grid", "How far do you agree with each statement?"),
  make("matrix.semantic", "q_sem", "Where does it sit between each pair?"),
  make("text.single_line", "q_text", "In a few words, why?", { required: true }),
  make("upload.file", "q_photo", "Please add a photo of where you use it.", { required: true, settings: { acceptTypes: ["image"], maxSizeMb: 10 } }),
];
const def = SurveyDefinition.parse({
  meta: { id: "mobile-e2e", code: "MOBE2E", title: "Phone journey", version: "1" },
  questions: qs,
  flow: [
    { type: "page", id: "p1", questionIds: ["q_choice"] },
    { type: "page", id: "p2", questionIds: ["q_scale"] },
    { type: "page", id: "p3", questionIds: ["q_grid", "q_sem"] },
    { type: "page", id: "p4", questionIds: ["q_text"] },
    { type: "page", id: "p5", questionIds: ["q_photo"] },
  ],
});

const db = new pg.Client(); await db.connect();
const SLUG = `mobileco-${Date.now().toString(36)}`;
const cust = (await db.query("insert into public.customers (slug, name) values ($1, 'Phone journey workspace') returning id", [SLUG])).rows[0].id;
const sv = (await db.query("insert into public.surveys (customer_id, code, title, status) values ($1, 'MOBE2E', 'Phone journey', 'live') returning id", [cust])).rows[0].id;
const ver = (await db.query("insert into public.survey_versions (survey_id, version, definition) values ($1, '1.0', $2) returning id", [sv, JSON.stringify(def)])).rows[0].id;
await db.query("update public.surveys set current_version_id = $1 where id = $2", [ver, sv]);
await db.query("insert into public.deployments (survey_id, version_id, client_slug, study_slug, mode, active) values ($1, $2, $3, 'phone', 'live', true)", [sv, ver, SLUG]);
/* a funded wallet for this project, so the live link starts (a project with no credit is read-only) */
await db.query("insert into public.project_wallets (customer_id, survey_id, balance, total_added, state) values ($1, $2, 1000000, 1000000, 'active')", [cust, sv]);

/* ---------------------------------------------------------------- a real PNG, and a file that only claims to be one */
function png(w, h) {
  const crcT = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = (x * 7 + y * 3) & 255; raw[i + 1] = (x ^ y) & 255; raw[i + 2] = (y * 5) & 255; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}
const PHOTO = png(900, 700);

/* ---------------------------------------------------------------- the phone */
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" });
const page = await ctx.newPage();
const errors = []; const requests = [];
page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
page.on("requestfinished", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/session/media")) requests.push(u.pathname.split("/").pop()); });
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const next = async () => { await page.locator('[data-testid="rs-next"]').tap(); };
const onPage = (qid) => page.waitForSelector(`[data-qid="${qid}"]`, { timeout: 20000 });

await page.goto(`${RUNTIME}/s/${SLUG}/phone`, { waitUntil: "networkidle" });
await onPage("q_choice");
ok("the live link opens on a phone and shows the first question; nothing scrolls sideways", await noSideScroll());
await shot("1-choice");

/* a required question left empty: the message is shown, inside the screen */
await next();
const err1 = page.locator('[data-qid="q_choice"] .rs-error-msg, [data-qid="q_choice"] .rs-errors').first();
await err1.waitFor({ timeout: 8000 }).catch(() => {});
ok("Next without an answer: a validation message appears on the question and inside the screen", await err1.isVisible().catch(() => false) && await page.evaluate(() => { const e = document.querySelector('[data-qid="q_choice"] .rs-error-msg, [data-qid="q_choice"] .rs-errors'); if (!e) return false; const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 1; }));
const opts = page.locator('[data-qid="q_choice"] .rs-option');
await opts.nth(1).tap();
const choiceCode = await page.evaluate(() => { const i = document.querySelectorAll('[data-qid="q_choice"] .rs-option input')[1]; return i?.value ?? null; });
await opts.nth(2).tap(); await opts.nth(1).tap();   // change of mind, and back
ok("an option can be chosen, changed and chosen again", await page.evaluate(() => document.querySelectorAll('[data-qid="q_choice"] .rs-option input')[1].checked));
await next(); await onPage("q_scale");

/* the scale */
const scale = await page.evaluate(() => {
  const root = document.querySelector('[data-qid="q_scale"]');
  const items = [...root.querySelectorAll(".rs-scale-item")];
  return { layout: root.querySelector("[data-scale-layout]")?.getAttribute("data-scale-layout"), nums: items.map((i) => i.querySelector(".rs-scale-num")?.textContent.trim()), texts: items.map((i) => i.querySelector(".rs-scale-text")?.textContent.trim() ?? ""),
    tops: items.map((i) => Math.round(i.getBoundingClientRect().top)), heights: items.map((i) => Math.round(i.getBoundingClientRect().height)), inside: items.every((i) => { const r = i.getBoundingClientRect(), b = root.getBoundingClientRect(); return r.left >= b.left - 1 && r.right <= b.right + 1; }) };
});
ok("the ten-point scale is drawn one point per row on the phone, in the configured order 1 to 10", scale.layout === "vertical" && scale.nums.join(",") === "1,2,3,4,5,6,7,8,9,10" && scale.tops.every((t, i) => i === 0 || t > scale.tops[i - 1]), `${scale.layout} ${scale.nums.join(",")}`);
ok("each label sits beside its own value: the ends and the labelled point, nothing invented for the rest", scale.texts[0] === "Not at all likely" && scale.texts[4] === "Somewhat likely" && scale.texts[9] === "Extremely likely" && scale.texts.filter(Boolean).length === 3, JSON.stringify(scale.texts));
ok("every point is a finger-sized row inside the question", scale.heights.every((h) => h >= 44) && scale.inside && await noSideScroll(), `min ${Math.min(...scale.heights)}px`);
await page.locator('[data-qid="q_scale"] .rs-scale-item').nth(6).tap();
ok("tapping 7 selects 7, and only 7", await page.evaluate(() => { const on = [...document.querySelectorAll('[data-qid="q_scale"] .rs-scale-item')].filter((i) => i.getAttribute("aria-checked") === "true"); return on.length === 1 && on[0].querySelector(".rs-scale-num").textContent.trim() === "7" && on[0].classList.contains("selected"); }));
await shot("2-scale-portrait");
/* rotate: the same scale fits on one line in landscape, and the answer is still 7 */
await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(400);
const land = await page.evaluate(() => { const root = document.querySelector('[data-qid="q_scale"]'); const row = root.querySelector('.rs-nps[data-scale-layout="horizontal"]'); if (!row) return null; const b = [...row.querySelectorAll("button")]; const ends = [...root.querySelectorAll(".rs-nps-labels span")].map((s) => s.getBoundingClientRect());
  return { oneLine: new Set(b.map((x) => Math.round(x.getBoundingClientRect().top))).size === 1, sel: b.filter((x) => x.classList.contains("selected")).map((x) => x.textContent.trim()).join(), leftUnderFirst: Math.abs(ends[0].left - b[0].getBoundingClientRect().left) < 6, rightUnderLast: Math.abs(ends[1].right - b.at(-1).getBoundingClientRect().right) < 6 }; });
ok("in landscape the scale is one line, its end labels under its two ends, and the answer is still 7", !!land && land.oneLine && land.sel === "7" && land.leftUnderFirst && land.rightUnderLast, JSON.stringify(land));
await shot("2-scale-landscape");
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400);
ok("back in portrait it is a column again, still 7", await page.evaluate(() => { const on = document.querySelector('[data-qid="q_scale"] .rs-scale-item[aria-checked="true"] .rs-scale-num'); return on?.textContent.trim() === "7"; }));
await next(); await onPage("q_grid");

/* the grids */
const grid = await page.evaluate(() => { const root = document.querySelector('[data-qid="q_grid"]'); return { wide: root.scrollWidth <= root.clientWidth + 1, scroller: [...root.querySelectorAll("*")].some((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1) }; });
const likertW = await page.evaluate(() => { const c = document.querySelector('[data-qid="q_grid"]').getBoundingClientRect(); const rows = [...document.querySelectorAll('[data-qid="q_grid"] tbody tr[data-rs-radiogroup]')].map((r) => r.getBoundingClientRect().width); return { card: Math.round(c.width), rows: rows.map(Math.round) }; });
ok("the Likert grid is one card per statement, as wide as the question, with no sideways scrolling", grid.wide && !grid.scroller && await noSideScroll() && likertW.rows.length === 3 && likertW.rows.every((w) => w >= likertW.card - 40), JSON.stringify(likertW));
/* real taps, one statement at a time: the 2nd, 4th and 5th point of rows 1–3 */
const gridPicks = [];
for (const [i, pick] of [[0, 1], [1, 3], [2, 4]]) {
  await page.locator('[data-qid="q_grid"] tbody tr[data-rs-radiogroup]').nth(i).locator(".rs-likert-band").nth(pick).tap();
  gridPicks.push(pick + 1);
}
ok("a point can be chosen on each of the three statements, and the grid counts them", (await page.locator('[data-qid="q_grid"] .rs-likert-progress').textContent())?.trim().startsWith("3 / 3"), JSON.stringify(gridPicks));
const sem = await page.evaluate(() => { const root = document.querySelector('[data-qid="q_sem"]'); const rows = [...root.querySelectorAll("tbody tr")].filter((r) => r.querySelector("input"));
  return rows.map((r) => { const cells = [...r.querySelectorAll("td")]; const poles = cells.filter((c) => c.classList.contains("rowlabel")).map((c) => c.getBoundingClientRect()); const pts = cells.filter((c) => !c.classList.contains("rowlabel")).map((c) => c.getBoundingClientRect()); const b = r.getBoundingClientRect();
    return { polesAbove: poles.every((p) => p.bottom <= pts[0].top + 1), leftLeft: poles[0].left < poles[1].left, oneLine: new Set(pts.map((p) => Math.round(p.top))).size === 1, inside: pts.every((p) => p.left >= b.left - 1 && p.right <= b.right + 1), w: Math.round(pts[0].width), h: Math.round(pts[0].height), labels: [...r.querySelectorAll(".rs-semantic-pt")].map((s) => getComputedStyle(s).display !== "none" && s.textContent.trim()).join("") }; }); });
ok("semantic differential: both poles above, seven points in one line between them, numbered, all inside the row", sem.length === 3 && sem.every((r) => r.polesAbove && r.leftLeft && r.oneLine && r.inside && r.w >= 40 && r.h >= 44 && r.labels === "1234567"), JSON.stringify(sem[0]));
await page.evaluate(() => { [...document.querySelectorAll('[data-qid="q_sem"] tbody tr')].filter((r) => r.querySelector("input")).forEach((r, i) => r.querySelectorAll("input")[[0, 3, 6][i]].click()); });
await shot("3-grids");
await next(); await onPage("q_text");

/* back and forward keep the answers */
await page.locator('[data-testid="rs-back"]').tap(); await onPage("q_grid");
await page.locator('[data-testid="rs-back"]').tap(); await onPage("q_scale");
ok("two steps back: the scale still shows 7", await page.evaluate(() => document.querySelector('[data-qid="q_scale"] .rs-scale-item[aria-checked="true"] .rs-scale-num')?.textContent.trim() === "7"));
await next(); await onPage("q_grid");
ok("forward again: the semantic differential still holds its three answers", await page.evaluate(() => [...document.querySelectorAll('[data-qid="q_sem"] input:checked')].length === 3));
await next(); await onPage("q_text");

/* typing */
const field = page.locator('[data-qid="q_text"] input[type="text"], [data-qid="q_text"] input:not([type]), [data-qid="q_text"] textarea').first();
await field.tap();
const typing = await page.evaluate(() => { const f = document.activeElement; const s = getComputedStyle(f); const r = f.getBoundingClientRect(); return { font: parseFloat(s.fontSize), h: Math.round(r.height), inView: r.top >= 0 && r.bottom <= window.innerHeight }; });
ok("the text field is at least 16px (no zoom on focus on an iPhone), 44px tall and in view when focused", typing.font >= 16 && typing.h >= 44 && typing.inView, JSON.stringify(typing));
await field.fill("Because it is quick — schnell und zuverlässig ✓");
await next(); await onPage("q_photo");

/* the upload */
const input = page.locator('[data-qid="q_photo"] input[type="file"]');
await input.setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF") });
const refusal = await page.locator('[data-testid="upload-error"]').textContent({ timeout: 8000 }).catch(() => "");
ok("a PDF is refused on an image question, in words", /Invalid file type/.test(refusal ?? ""), (refusal ?? "").slice(0, 80));
await input.setInputFiles({ name: "IMG_0042.png", mimeType: "image/png", buffer: PHOTO });
await page.locator('[data-qid="q_photo"] .rs-up-row').waitFor({ timeout: 30000 }).catch(() => {});
const up = await page.evaluate(async () => { const row = document.querySelector('[data-qid="q_photo"] .rs-up-row'); if (!row) return { row: false, err: document.querySelector('[data-testid="upload-error"]')?.textContent ?? "" }; const img = row.querySelector("img"); if (img && !img.complete) await new Promise((r) => { img.onload = img.onerror = r; setTimeout(r, 8000); });
  return { row: true, name: row.querySelector(".rs-up-name")?.textContent, img: img ? [img.naturalWidth, img.naturalHeight] : null, src: img?.getAttribute("src")?.replace(/s=[^&]+/, "s=…") ?? "", removeW: Math.round(row.querySelector(".rs-up-x")?.getBoundingClientRect().width ?? 0) }; });
ok("the photo uploads although the browser cannot reach the store: the runtime carried it", up.row && requests.includes("ticket") && requests.includes("relay") && requests.includes("confirm"), `${JSON.stringify(up)} requests=${[...new Set(requests)].join(",")}`);
ok("a thumbnail that cannot be fetched becomes a picture icon, not a broken image", await page.locator('[data-testid="upload-thumb-fallback"]').count() === 1 && await page.locator('[data-qid="q_photo"] .rs-up-row img').count() === 0);
ok("the row's remove button is finger-sized, and the row says the file is uploaded", up.removeW >= 40 && /Uploaded/.test(await page.locator('[data-testid="upload-ok"]').textContent() ?? ""), `${up.removeW}px`);
/* the same photo chosen again is not sent again */
await input.setInputFiles({ name: "IMG_0042.png", mimeType: "image/png", buffer: PHOTO });
const again = await page.locator('[data-testid="upload-error"]').textContent({ timeout: 8000 }).catch(() => "");
ok("choosing the same photo again does not upload it twice", /already added/.test(again ?? "") && requests.filter((x) => x === "ticket").length === 1 && await page.locator('[data-qid="q_photo"] .rs-up-row').count() === 1, again ?? "");
await shot("5-upload");
await next();
await page.waitForFunction(() => !document.querySelector('[data-qid]') && document.body.innerText.trim().length > 0 && !/Saving your answers/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
const endText = await page.evaluate(() => document.body.innerText.trim().slice(0, 200));
ok("the survey ends on its completion page, which fits the screen", !await page.locator("[data-qid]").count() && endText.length > 0 && await noSideScroll(), endText.replace(/\s+/g, " ").slice(0, 80));
await shot("6-end");
ok("no script error anywhere on the way", errors.length === 0, errors[0] ?? "");
await browser.close();

/* ---------------------------------------------------------------- what the database holds */
const r = (await db.query("select status, answers, session_id from public.responses where survey_id = $1 order by started_at desc limit 1", [sv])).rows[0];
const a = r?.answers ?? {};
ok("the response is complete", r?.status === "complete", r?.status);
ok("the scale answer is the number tapped: 7", Number(a.q_scale) === 7, JSON.stringify(a.q_scale));
ok("the choice is the second option", String(a.q_choice) === String(choiceCode), `${JSON.stringify(a.q_choice)} vs ${choiceCode}`);
const g = a.q_grid ?? {}; const rows = def.questions.find((q) => q.id === "q_grid").rows.map((x) => String(x.code)); const codes = def.questions.find((q) => q.id === "q_grid").options.map((o) => String(o.code));
ok("the Likert answers belong to the rows they were tapped on", rows.every((rc, i) => String(g[rc]) === codes[gridPicks[i] - 1]), JSON.stringify(g));
const s = a.q_sem ?? {}; const srows = def.questions.find((q) => q.id === "q_sem").rows.map((x) => String(x.code));
ok("the semantic differential stored 1, 4 and 7 against its three pairs", srows.map((rc) => String(s[rc])).join(",") === "1,4,7", JSON.stringify(s));
ok("the text is stored exactly, accents and symbols included", a.q_text === "Because it is quick — schnell und zuverlässig ✓", JSON.stringify(a.q_text));
const f = Array.isArray(a.q_photo) ? a.q_photo[0] : a.q_photo;
const m = (await db.query("select status, bytes, mime_type, kind, error from public.media_objects where survey_id = $1", [sv])).rows;
ok("the photo is one stored object of the right size and type, and the answer points at it", m.length === 1 && m[0].status === "stored" && Number(m[0].bytes) === PHOTO.length && m[0].mime_type === "image/png" && m[0].kind === "answer_upload" && f?.name === "IMG_0042.png" && Number(f?.size) === PHOTO.length && /^\/api\/media\//.test(f?.url ?? ""), JSON.stringify({ m, f }));
/* who may fetch the stored photo */
/* The thumbnail's address is the runtime's own, which answers with a short-lived signed address in the store —
   for the session that uploaded it and nobody else. The picture itself cannot be fetched here: this run's store
   has no web address (that is the point of the run). */
const thumb = `${f?.url ?? ""}?s=${encodeURIComponent(r?.session_id ?? "")}`;
const mine = await fetch(RUNTIME + thumb, { redirect: "manual" });
const anon = await fetch(RUNTIME + thumb.replace(/\?s=.*$/, ""), { redirect: "manual" });
const other = await fetch(RUNTIME + thumb.replace(/\?s=.*$/, "?s=00000000-0000-4000-8000-000000000000"), { redirect: "manual" });
ok("the thumbnail address gives this session a signed address in the store, and gives nobody else anything", /^\/api\/media\//.test(thumb) && [302, 303, 307, 308].includes(mine.status) && /X-Amz-Signature|signature|sig=/i.test(mine.headers.get("location") ?? "") && anon.status >= 400 && other.status >= 400, `mine ${mine.status}, no session ${anon.status}, another session ${other.status}`);
await db.end();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
