/**
 * THE RESPONDENT'S SURVEY ON EVERY WIDTH (2027-01-01).
 *
 * Every selectable question variant, created as the Studio picker creates it, drawn by the real runtime (/preview)
 * at nine widths from a 320px phone to a 1280px desktop — twice: with its starter content, and with the long
 * labels a translated survey has. For each question at each width it measures, in the page:
 *
 *   escapes     something is drawn outside the question's own box (nothing may be, at any width)
 *   pageScroll  the page itself scrolls sideways
 *   clipped     text cut off by a box that hides its overflow
 *   overlap     two pieces of text drawn on top of each other
 *   wraps       a scale whose points have broken onto more than one line (its end labels then point at nothing)
 *   tiny        a control a finger cannot hit: smaller than 40 × 40 CSS px on a phone width (36 at 320px; a slider
 *               32 across). Not counted: words in running text (the highlighter) and a carousel's dots, which
 *               repeat the ‹ › buttons beside them.
 *   small       text under 12px
 *   scrollsX    content that scrolls sideways inside the question (allowed, reported)
 *
 * and fails on any of the first six. `tiny` counts the whole tappable area: a radio inside a label is as large as
 * the label.
 *
 *   RUNTIME_URL=http://localhost:3001 node scripts/mobile-survey-audit.mjs [--out dir] [--shots] [--only variant,…] [--widths 320,390] [--browser webkit]
 *
 * With --out it writes report.json and, with --shots, a picture of every failing question.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import * as pw from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";
import { SurveyDefinition, QUESTION_VARIANTS, isSelectableVariant } from "../packages/schema/dist/index.js";
import * as E from "../packages/engine/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const OUT = arg("--out");
const SHOTS = process.argv.includes("--shots");
const ONLY = arg("--only")?.split(",") ?? null;
const WIDTHS = (arg("--widths")?.split(",").map(Number)) ?? [320, 360, 375, 390, 414, 430, 768, 1024, 1280];
const PHONE_MAX = 480;
/* the engine: chromium (default), webkit (Safari's) or firefox — whichever is installed; --browser or BROWSER */
const ENGINE = arg("--browser") ?? process.env.BROWSER ?? "chromium";
if (!pw[ENGINE]) { console.error(`unknown browser "${ENGINE}" (chromium, webkit, firefox)`); process.exit(2); }
if (OUT) mkdirSync(OUT, { recursive: true });

let n = 0; const ids = (p) => `${p}_${++n}`;
const SAMPLE_IMAGE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#dde"/><rect x="40" y="40" width="200" height="120" fill="#88a"/><circle cx="460" cy="260" r="80" fill="#a88"/></svg>')}`;
const NOT_DRAWN = new Set(["calculated", "hidden", "embedded_data"]);
const LONG = ["Überhaupt nicht wahrscheinlich, dass ich es weiterempfehlen würde", "Eher unwahrscheinlich", "Weder wahrscheinlich noch unwahrscheinlich", "Eher wahrscheinlich, unter bestimmten Voraussetzungen", "Außerordentlich wahrscheinlich und ohne jede Einschränkung"];
const long = (i) => LONG[i % LONG.length];

function build(stress) {
  const variants = QUESTION_VARIANTS.filter((v) => v.status === "stable" && isSelectableVariant(v) && (!ONLY || ONLY.includes(v.id)));
  const qs = variants.map((v, i) => {
    const q = E.withStarterOptions(E.createQuestionFromVariant(v, { code: `V${i + 1}`, variableName: `V${i + 1}` }, ids), ids);
    q.text = q.text || `${v.label} (${v.id})`;
    if (q.type === "hotspot" || q.type === "annotation" || /^(hotspot|image)\./.test(v.id)) q.settings = { ...q.settings, imageUrl: q.settings?.imageUrl || SAMPLE_IMAGE };
    if (stress) {
      q.text = `${q.text} — Wie wahrscheinlich ist es, dass Sie dieses Produkt einer Freundin, einem Kollegen oder einem Familienmitglied weiterempfehlen würden?`;
      q.instruction = q.instruction || "Bitte wählen Sie die Antwort, die Ihrer Meinung am nächsten kommt.";
      q.options = (q.options ?? []).map((o, k) => ({ ...o, label: /^\d+$/.test(String(o.label)) ? o.label : long(k) }));
      q.rows = (q.rows ?? []).map((r, k) => ({ ...r, label: String(r.label).includes("|") ? `${long(k).slice(0, 28)} | ${long(k + 1).slice(0, 28)}` : `${long(k)} (${k + 1})` }));
      q.columns = (q.columns ?? []).map((c, k) => ({ ...c, label: long(k + 2) }));
      if (q.type === "nps") {
        /* the shape reported: ten points, named ends, and names on points in between */
        q.settings = { ...q.settings, minValue: 1, maxValue: 10, npsLeftLabel: "Not at all likely", npsRightLabel: "Extremely likely", scalePointLabels: { 1: "Not at all", 5: "Somewhat likely", 10: "Likely" } };
        if (v.id === "single_select.nps") q.settings = { ...q.settings, minValue: 0, scalePointLabels: { 0: "Not at all", 5: "Neutral", 10: "Likely" } };
      }
      if (q.settings?.sliderLeftLabel) q.settings = { ...q.settings, sliderLeftLabel: long(0), sliderRightLabel: long(4) };
    }
    return { q, v };
  });
  const drawn = qs.filter(({ q, v }) => !NOT_DRAWN.has(q.type) && !/^ai\.(classification|sentiment)$/.test(v.id));
  const def = SurveyDefinition.parse({ meta: { id: "mobile", code: "MOB", title: "Every type", version: "1" }, questions: qs.map((x) => x.q), flow: [{ type: "page", id: "p", questionIds: qs.map((x) => x.q.id) }] });
  return { def, drawn: drawn.map(({ q, v }) => ({ id: q.id, variant: v.id, type: q.type })) };
}

/* runs in the page */
function measure([expected, phone]) {
  const out = { pageScroll: document.documentElement.scrollWidth > window.innerWidth + 1, questions: [] };
  const visible = (el) => { const s = getComputedStyle(el); if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const hiddenForSr = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if ((s.position === "absolute" || s.position === "fixed") && (parseFloat(s.width) <= 1 || s.clip !== "auto" || s.clipPath !== "none")) return true; if (e.classList.contains("sr-only") || e.classList.contains("rs-sr")) return true; } return false; };
  const scroller = (el, root) => { for (let e = el.parentElement; e && e !== root.parentElement; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) return e; } return null; };
  const clipper = (el, root) => { for (let e = el.parentElement; e && e !== root.parentElement; e = e.parentElement) { const s = getComputedStyle(e); if (/(hidden|clip)/.test(s.overflowX) || /(hidden|clip)/.test(s.overflowY)) return e; } return null; };
  const turnedFace = (el, root) => { for (let e = el; e && e !== root; e = e.parentElement) if (getComputedStyle(e).backfaceVisibility === "hidden") return e; return null; };
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}`;
  for (const { id, variant } of expected) {
    const root = document.querySelector(`[data-qid="${id}"]`);
    const rec = { id, variant, missing: !root, escapes: [], clipped: [], overlap: [], wraps: [], tiny: [], small: [], scrollsX: false };
    out.questions.push(rec);
    if (!root) continue;
    const box = root.getBoundingClientRect();
    const all = [...root.querySelectorAll("*")].filter(visible);
    /* escapes: outside the question box and not inside something that scrolls or deliberately hides it */
    for (const el of all) {
      if (hiddenForSr(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > box.right + 1.5 || r.left < box.left - 1.5) {
        if (scroller(el, root)) { rec.scrollsX = true; continue; }
        if (clipper(el, root)) continue;
        if (getComputedStyle(el).position === "fixed") continue;
        rec.escapes.push(`${name(el)} ${Math.round(r.left - box.left)}..${Math.round(r.right - box.left)} of ${Math.round(box.width)}`);
      }
    }
    /* text leaves */
    const leaves = all.filter((el) => !hiddenForSr(el) && [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim().length > 0));
    for (const el of leaves) {
      const s = getComputedStyle(el);
      if (parseFloat(s.fontSize) < 12 && el.textContent.trim().length > 1) rec.small.push(`${name(el)} ${parseFloat(s.fontSize)}px`);
      const hides = /(hidden|clip)/.test(s.overflowX) || s.textOverflow === "ellipsis";
      if (hides && el.scrollWidth > el.clientWidth + 1 && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) rec.clipped.push(`${name(el)} "${el.textContent.trim().slice(0, 30)}"`);
    }
    /* overlap: the rectangles of the text itself (ranges), so padding does not count */
    const rects = leaves.slice(0, 260).map((el) => { const rg = document.createRange(); rg.selectNodeContents(el); const r = rg.getBoundingClientRect(); return { el, r }; }).filter((x) => x.r.width > 2 && x.r.height > 2);
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 3 && h > 3) {
        const ca = clipper(a.el, root), cb = clipper(b.el, root); if (ca || cb) continue;
        /* the two faces of a flip card occupy the same box by design; only one faces the reader */
        const fa = turnedFace(a.el, root), fb = turnedFace(b.el, root); if (fa !== fb) continue;
        rec.overlap.push(`${name(a.el)} "${a.el.textContent.trim().slice(0, 18)}" × ${name(b.el)} "${b.el.textContent.trim().slice(0, 18)}"`); }
    }
    /* a scale whose points wrap */
    for (const row of root.querySelectorAll(".rs-nps, .rs-stars, .rs-scale-row, [data-scale-row]")) {
      if (row.closest("[data-scale-layout='vertical']")) continue;
      const tops = new Set([...row.children].filter(visible).map((c) => Math.round(c.getBoundingClientRect().top / 8)));
      if (tops.size > 1) rec.wraps.push(`${name(row)} on ${tops.size} lines`);
    }
    /* touch targets */
    if (phone) {
      const seen = new Set();
      for (const el of root.querySelectorAll("button, a[href], select, input:not([type=hidden]), textarea, [role=radio], [role=checkbox], [role=button], [role=slider], [role=option], summary")) {
        if (!visible(el) && !(el.tagName === "INPUT" && el.closest("label"))) continue;
        if (el.disabled || el.getAttribute("aria-hidden") === "true" || el.tabIndex === -1 && el.tagName !== "INPUT") continue;
        /* the tappable area: the control, or the label that wraps it, or the label that names it */
        let hit = el;
        if (el.tagName === "INPUT" && /^(radio|checkbox|file)$/.test(el.type)) hit = el.closest("label") ?? (el.id && root.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ?? el.parentElement ?? el;
        if (el.tagName === "INPUT" && el.type === "range") hit = el;
        if (!visible(hit) || seen.has(hit)) continue;
        seen.add(hit);
        const r = hit.getBoundingClientRect();
        /* 40 CSS px; 36 on a 320px screen, where seven calendar days or seven scale points across cannot be wider.
           A slider is judged on its thickness only (its length is the scale). */
        if (hit.matches(".rs-hl-w, .rs-carousel-dots .dot, .rs-carousel-dots *")) continue;   // words in running text; dots that duplicate the ‹ › buttons beside them
        const min = el.tagName === "INPUT" && el.type === "range" ? 32 : (window.innerWidth < 360 ? 36 : 40);
        const isRange = el.tagName === "INPUT" && el.type === "range";
        if (isRange ? Math.min(r.width, r.height) < min - 0.5 : (r.width < min - 0.5 || r.height < min - 0.5)) rec.tiny.push(`${name(el)} ${Math.round(r.width)}×${Math.round(r.height)} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 16)}"`);
      }
    }
  }
  return out;
}

const FAILS = ["escapes", "clipped", "overlap", "wraps", "tiny"];
const browser = await pw[ENGINE].launch();
const report = { runtime: RUNTIME, browser: ENGINE, widths: WIDTHS, passes: {} };
let failed = 0, checked = 0;
for (const stress of [false, true]) {
  const pass = stress ? "long-labels" : "starter";
  const { def, drawn } = build(stress);
  report.passes[pass] = {};
  for (const width of WIDTHS) {
    const phone = width <= PHONE_MAX;
    const ctx = await browser.newContext({ viewport: { width, height: phone ? 780 : 900 }, ...(width < 1024 ? { hasTouch: true, deviceScaleFactor: 1, ...(ENGINE === "firefox" ? {} : { isMobile: true }) } : {}) });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
    await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
    await sendPreview(page, { definition: def }, { selector: "[data-qid]", timeout: 90000 });
    await page.waitForTimeout(1500);
    /* images are lazy: walk the page once so every one has loaded before anything is measured */
    await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); } window.scrollTo(0, 0); });
    await page.waitForTimeout(1200);
    const m = await page.evaluate(measure, [drawn, phone]);
    const bad = m.questions.filter((q) => q.missing || FAILS.some((k) => q[k].length));
    report.passes[pass][width] = { pageScroll: m.pageScroll, errors, questions: m.questions };
    checked += m.questions.length;
    failed += bad.length + (m.pageScroll ? 1 : 0) + errors.length;
    const counts = Object.fromEntries(FAILS.map((k) => [k, m.questions.filter((q) => q[k].length).length]));
    console.log(`${bad.length || m.pageScroll || errors.length ? "FAIL" : "PASS"}  [${pass}] ${width}px — ${m.questions.length} questions; ${bad.length} with faults ${JSON.stringify(counts)}${m.pageScroll ? "; THE PAGE SCROLLS SIDEWAYS" : ""}${errors.length ? `; ${errors[0]}` : ""}`);
    if (process.argv.includes("--list")) for (const q of bad) console.log(`        ${q.variant}: ${FAILS.filter((k) => q[k].length).map((k) => `${k}=${q[k].slice(0, 2).join(" | ")}`).join("; ")}${q.missing ? "missing" : ""}`);
    if (OUT && SHOTS) for (const q of bad.slice(0, 200)) { try { await page.locator(`[data-qid="${q.id}"]`).screenshot({ path: `${OUT}/${pass}-${width}-${q.variant}.png` }); } catch { /* not drawable */ } }
    await ctx.close();
  }
}
await browser.close();
if (OUT) writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
console.log(`\n${checked} question renderings checked in ${ENGINE}; ${failed} with faults`);
process.exit(failed ? 1 : 0);
