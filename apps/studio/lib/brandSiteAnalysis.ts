/**
 * A WEBSITE, READ FOR ITS DESIGN (2026-12-31) — the whole analysis behind Branding → "From your website", in one
 * place so that anything else that needs a site's look (Intelligent Mode, a template) calls the same function.
 *
 * It used to be forty lines inside the API route: fetch once, and on ANY failure say "Couldn't reach that site."
 * (And the fetch itself failed for every host name — see `fetchHtmlSafely`.) Now:
 *
 *   1 validate    the address is a public http(s) address
 *   2 connect     fetch the page — and when that fails for a reason another way round might cure, try the other
 *                 ways once each: the www. / bare form of the name, plain http when https cannot be negotiated, a
 *                 second request with a fuller set of browser headers when the server answered 403/406/429/5xx,
 *                 one more try after a cut connection. Each attempt is recorded.
 *   3 page        what came back is a page — not a bot check, not a sign-in wall
 *   4 styles      its linked stylesheets (up to six), its preloaded styles and its web app manifest
 *   5 analyse     colours (the existing scorer), fonts, the corner radius of its buttons, its name and logo
 *
 * WHAT IT DOES NOT DO. It does not run the page's JavaScript: there is no browser here. A site that draws itself
 * in the browser is still read through what it ships as files — its stylesheets, manifest, theme colour and icons —
 * and when those hold nothing the result says the page is drawn by JavaScript, not that the site is unreachable.
 * It never gets past a bot check, a sign-in or a paywall: it says which one stopped it, and what to do instead.
 */
import { ScrapeError, analyzeBrandHtml, extractStylesheetLinks, fetchHtmlSafely, scrapeErrorOf, validateScrapeUrl, type FetchedPage, type RankedSeed, type ScrapeFailure } from "./brandScrapeCore.ts";

export type SiteStageKey = "validate" | "connect" | "page" | "styles" | "analyse";
export interface SiteStage { key: SiteStageKey; label: string; status: "done" | "failed" | "skipped"; detail: string }
export type SiteProblem = ScrapeFailure | "bot_check" | "sign_in" | "not_found" | "rate_limited" | "server_error" | "forbidden" | "javascript_only" | "no_colours";

export interface SiteAnalysis {
  ok: boolean;
  /** where the colours came from */
  source: "meta" | "css" | "manifest" | "none";
  seeds: RankedSeed[];
  logoUrl: string | null;
  /** font families the site uses, most used first — names only */
  fonts: string[];
  /** the corner radius of its buttons, px, when its styles say one */
  radiusPx: number | null;
  siteName: string | null;
  finalUrl: string | null;
  stages: SiteStage[];
  /** every request made for the page itself, in order */
  attempts: { url: string; how: string; outcome: string }[];
  /** set when ok is false */
  problem?: SiteProblem;
  error?: string;
  /** what the researcher can do instead, in order of usefulness */
  next?: string[];
}

export interface AnalyzeOptions {
  timeoutMs?: number;
  maxPageBytes?: number;
  maxStylesheetBytes?: number;
  maxStylesheets?: number;
  /** TEST SEAMS — never set from a request */
  isAddressAllowed?: (ip: string) => boolean;
  insecureTls?: boolean;
  pauseMs?: number;
}

const BROWSER_HEADERS: Record<string, string> = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "cache-control": "no-cache",
  "upgrade-insecure-requests": "1",
};

const ALTERNATIVES = ["Upload the logo and use “Detect logo colors”.", "Enter the brand colour as a hex code.", "Upload the brand guidelines as a PDF."];

/* ------------------------------------------------------------------ what stopped us, said as what it is */

const BOT_WORDS = /just a moment|checking your browser|attention required|cf-chl|challenge-platform|captcha|are you a (?:human|robot)|verify you are human|px-captcha|datadome|perimeterx|incapsula|access denied.{0,80}(?:reference|akamai)|enable javascript and cookies to continue|unusual traffic/i;

/** a bot check, by its headers or by the first words of the page it served */
export function looksLikeBotCheck(status: number | undefined, headers: Record<string, string> = {}, text = ""): boolean {
  if (headers["cf-mitigated"] || headers["x-datadome"] || headers["x-amzn-waf-action"]) return true;
  const head = text.slice(0, 6000);
  if (status !== undefined && [401, 403, 406, 429, 503].includes(status) && BOT_WORDS.test(head)) return true;
  /* a 200 that is only the check: short, with the check's words in its title */
  if (status === undefined || status === 200) {
    const title = /<title[^>]*>([\s\S]{0,120}?)<\/title>/i.exec(head)?.[1] ?? "";
    if (/just a moment|attention required|access denied|are you a robot|security check|verify you are human/i.test(title) && text.length < 60_000) return true;
  }
  return false;
}

export function describeProblem(e: ScrapeError): { problem: SiteProblem; error: string; next: string[]; retryable: boolean } {
  const withAlt = (...first: string[]) => [...first, ...ALTERNATIVES];
  switch (e.code) {
    case "invalid": return { problem: "invalid", error: e.message, next: ["Enter the site's address, for example www.example.com."], retryable: false };
    case "blocked_address": return { problem: "blocked_address", error: "That address is on a private network or is not a public website, so it cannot be read from here.", next: withAlt(), retryable: false };
    case "dns": return { problem: "dns", error: "No website was found at that name — it does not resolve to a server. Check the spelling of the address.", next: withAlt("Check the address for a typing mistake."), retryable: false };
    case "tls": return { problem: "tls", error: `The site's secure connection could not be verified: ${e.message}. It was not read, because a certificate that cannot be verified may not be the real site.`, next: withAlt(), retryable: false };
    case "refused": return { problem: "refused", error: "The server at that address refused the connection — the site may be down, or may not accept visits from outside its own network.", next: withAlt("Try again in a few minutes."), retryable: true };
    case "timeout": return { problem: "timeout", error: "The site did not answer within the time allowed. It may be slow or down right now.", next: withAlt("Try again in a few minutes."), retryable: true };
    case "too_large": return { problem: "too_large", error: "That page is too large to analyse (more than 2 MB of HTML).", next: withAlt("Try the site's home page, or a simpler page of the same site."), retryable: false };
    case "redirects": return { problem: "redirects", error: "That address redirects more than five times without arriving at a page.", next: withAlt("Open the site in a browser and paste the address it ends on."), retryable: false };
    case "not_html": return { problem: "not_html", error: `That address is a file, not a web page: ${e.message.replace(/^that URL isn't a web page\s*/i, "").replace(/[()]/g, "") || "unknown type"}.`, next: withAlt("Enter the address of the site's home page."), retryable: false };
    case "status": {
      const s = e.status ?? 0;
      if (looksLikeBotCheck(s, e.headers, e.snippet)) return { problem: "bot_check", error: `The site is behind a bot check (it answered ${s} with a challenge page), and this tool does not try to get past one.`, next: withAlt(), retryable: false };
      if (s === 401 || s === 407) return { problem: "sign_in", error: `That page needs a sign-in (${s}); only pages anyone can open are read.`, next: withAlt("Enter a public page of the same site, such as its home page."), retryable: false };
      if (s === 404 || s === 410) return { problem: "not_found", error: `The site answered that there is no page at that address (${s}).`, next: withAlt("Check the address, or enter the site's home page."), retryable: false };
      if (s === 429) return { problem: "rate_limited", error: "The site is limiting how often it can be visited right now (429).", next: withAlt("Try again in a few minutes."), retryable: true };
      if (s === 403 || s === 406 || s === 451) return { problem: "forbidden", error: `The site refused to show that page to this tool (${s}). Some sites only answer ordinary browsers.`, next: withAlt(), retryable: true };
      if (s >= 500) return { problem: "server_error", error: `The site answered with an error of its own (${s}); it may be down right now.`, next: withAlt("Try again in a few minutes."), retryable: true };
      return { problem: "status", error: `The site answered ${s}, which is not a page.`, next: withAlt(), retryable: false };
    }
    default: return { problem: "network", error: `The connection to the site failed: ${e.message}.`, next: withAlt("Try again in a few minutes."), retryable: true };
  }
}

/* ------------------------------------------------------------------ more than colours */

const GENERIC_FONTS = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded", "inherit", "initial", "unset", "revert", "emoji", "math", "fangsong", "-apple-system", "blinkmacsystemfont", "segoe ui", "roboto", "helvetica neue", "helvetica", "arial", "noto sans", "liberation sans", "apple color emoji", "segoe ui emoji", "segoe ui symbol", "noto color emoji", "times new roman", "times", "courier new", "courier", "georgia", "verdana", "tahoma", "consolas", "menlo", "monaco", "sfmono-regular"]);
const ICON_FONT = /icon|awesome|glyph|material symbols|material icons|fontello|icomoon|swiper|slick|dashicons|bootstrap-icons|feather|ionicons|themify|eleganticons/i;

/** the font families a page uses, most used first: the ones it loads by name, then the ones its styles ask for */
export function extractFonts(html: string, css: string, max = 3): string[] {
  const score = new Map<string, number>();
  const add = (raw: string, w: number) => {
    const name = raw.replace(/["']/g, "").replace(/\s+/g, " ").trim();
    if (!name || name.length > 40 || /^var\(|^[-\d]/.test(name) || /[{};()<>\\]/.test(name)) return;
    if (GENERIC_FONTS.has(name.toLowerCase()) || ICON_FONT.test(name)) return;
    score.set(name, (score.get(name) ?? 0) + w);
  };
  /* Google Fonts and Bunny Fonts links say the family in the address */
  for (const m of html.matchAll(/https?:\/\/fonts\.(?:googleapis\.com|bunny\.net)\/css2?\?([^"'\s>]+)/gi)) {
    for (const f of m[1].replace(/&amp;/g, "&").matchAll(/family=([^&]+)/gi)) {
      let value = f[1].replace(/\+/g, " ");
      try { value = decodeURIComponent(value); } catch { /* keep it as written */ }
      for (const one of value.split("|")) add(one.split(":")[0], 6);
    }
  }
  const corpus = `${css}\n${[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n")}`;
  /* a declared web font the page ships itself */
  for (const m of corpus.matchAll(/@font-face\s*\{[^}]*?font-family\s*:\s*([^;}]+)/gi)) add(m[1].split(",")[0], 2);
  /* what the text is set in: body and headings weigh most */
  for (const m of corpus.matchAll(/([^{}]*)\{([^{}]*?)\}/g)) {
    const decl = /(?:^|;)\s*font(?:-family)?\s*:\s*([^;]+)/i.exec(m[2]);
    if (!decl) continue;
    const list = /font-family/i.test(decl[0]) ? decl[1] : decl[1].replace(/^.*?\d(?:px|rem|em|%|pt)(?:\s*\/\s*[\d.]+(?:px|rem|em|%)?)?\s+/i, "");
    const first = list.split(",")[0];
    const sel = m[1].toLowerCase();
    add(first, /(^|[\s,>])(?:body|html|:root)\b/.test(sel) ? 5 : /(^|[\s,>])h[1-3]\b/.test(sel) ? 3 : 1);
  }
  for (const m of corpus.matchAll(/--[\w-]*font[\w-]*\s*:\s*([^;}]+)/gi)) add(m[1].split(",")[0], 2);
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([n]) => n);
}

/** the corner radius the site gives its buttons, in px — the most common one; null when its styles say none */
export function extractButtonRadius(css: string): number | null {
  const counts = new Map<number, number>();
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*?)\}/g)) {
    if (!/(?:^|[\s,.>#-])(?:button|btn|cta)\b|\[type=["']?(?:submit|button)/i.test(m[1])) continue;
    const r = /(?:^|;)\s*border-radius\s*:\s*([^;]+)/i.exec(m[2]);
    if (!r) continue;
    const v = /^\s*([\d.]+)(px|rem|em)?\b/.exec(r[1]);
    if (!v) continue;
    const px = Math.round(Number(v[1]) * (v[2] === "rem" || v[2] === "em" ? 16 : 1));
    if (!Number.isFinite(px) || px < 0) continue;
    const capped = Math.min(px, 28); // a pill (999px) is the largest radius the survey's buttons take
    counts.set(capped, (counts.get(capped) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return best ? best[0] : null;
}

export function extractSiteName(html: string): string | null {
  const meta = /<meta\b[^>]*property\s*=\s*["']og:site_name["'][^>]*>/i.exec(html)?.[0];
  const og = meta ? /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(meta) : null;
  const raw = (og?.[1] ?? og?.[2] ?? /<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  if (!raw) return null;
  /* "Acme — Home", "Home | Acme": keep the short side that is not a page name */
  const parts = raw.split(/\s+[|–—·:-]\s+/).map((p) => p.trim()).filter(Boolean);
  const pick = parts.find((p) => !/^(?:home|homepage|welcome|official (?:site|website)|index)$/i.test(p)) ?? raw;
  return pick.slice(0, 80);
}

/** `<link rel="manifest">` and styles the page only preloads, resolved */
export function extractManifestLink(html: string, baseUrl: string): string | null {
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel\s*=\s*["']?\s*manifest/i.test(m[0])) continue;
    const href = /href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i.exec(m[0]);
    try { return new URL(href?.[1] ?? href?.[2] ?? "", baseUrl).toString(); } catch { return null; }
  }
  return null;
}
export function extractPreloadedStyles(html: string, baseUrl: string, max = 3): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel\s*=\s*["']?\s*preload/i.test(m[0]) || !/as\s*=\s*["']?\s*style/i.test(m[0])) continue;
    const href = /href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i.exec(m[0]);
    try { out.push(new URL(href?.[1] ?? href?.[2] ?? "", baseUrl).toString()); } catch { /* skip */ }
    if (out.length >= max) break;
  }
  return out;
}

/** a page with almost no words of its own and an empty mount point: it is drawn in the browser */
export function looksJavaScriptOnly(html: string): boolean {
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const text = body.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length < 200 && /<div\b[^>]*\bid\s*=\s*["']?(?:root|app|__next|__nuxt|svelte|main-app)["']?[^>]*>\s*<\/div>|<app-root\b/i.test(body) && /<script\b/i.test(html);
}

/* ------------------------------------------------------------------ the pipeline */

const hostSwap = (u: URL): URL | null => {
  if (/^[\d.]+$/.test(u.hostname) || u.hostname.includes(":") || u.hostname === "localhost") return null;
  const v = new URL(u.toString());
  if (u.hostname.startsWith("www.")) v.hostname = u.hostname.slice(4);
  else if (u.hostname.split(".").length === 2) v.hostname = `www.${u.hostname}`;
  else return null;
  return v;
};
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function analyzeWebsite(rawUrl: string, opts: AnalyzeOptions = {}): Promise<SiteAnalysis> {
  const stages: SiteStage[] = [];
  const attempts: SiteAnalysis["attempts"] = [];
  const base: SiteAnalysis = { ok: false, source: "none", seeds: [], logoUrl: null, fonts: [], radiusPx: null, siteName: null, finalUrl: null, stages, attempts };
  const stage = (key: SiteStageKey, label: string, status: SiteStage["status"], detail: string) => { stages.push({ key, label, status, detail }); };
  const skipRest = (from: SiteStageKey) => {
    const all: [SiteStageKey, string][] = [["validate", "Check the address"], ["connect", "Reach the site"], ["page", "Read the page"], ["styles", "Read its styles"], ["analyse", "Work out the design"]];
    for (const [k, l] of all.slice(all.findIndex(([k2]) => k2 === from) + 1)) stage(k, l, "skipped", "Not reached.");
  };
  const fail = (at: SiteStageKey, label: string, e: ScrapeError): SiteAnalysis => {
    const d = describeProblem(e);
    stage(at, label, "failed", d.error);
    skipRest(at);
    return { ...base, problem: d.problem, error: d.error, next: d.next };
  };

  /* 1 — the address */
  const v = validateScrapeUrl(rawUrl);
  if (!v.ok) return fail("validate", "Check the address", new ScrapeError(/reachable/i.test(v.error) ? "blocked_address" : "invalid", v.error));
  stage("validate", "Check the address", "done", v.url.toString());

  /* 2 — the page, by the ways round that might cure the failure at hand */
  const common = { timeoutMs: opts.timeoutMs ?? 10_000, maxBytes: opts.maxPageBytes ?? 2_000_000, ...(opts.isAddressAllowed ? { isAddressAllowed: opts.isAddressAllowed } : {}), ...(opts.insecureTls ? { insecureTls: true } : {}) };
  const tried = new Set<string>();
  const attempt = async (url: string, how: string, headers?: Record<string, string>): Promise<FetchedPage | ScrapeError> => {
    tried.add(`${url}|${headers ? "b" : "p"}`);
    try {
      const page = await fetchHtmlSafely(url, { ...common, ...(headers ? { headers, accept: headers.accept } : {}) });
      attempts.push({ url, how, outcome: page.finalUrl !== url ? `answered, after redirecting to ${page.finalUrl}` : "answered" });
      return page;
    } catch (e) {
      const err = scrapeErrorOf(e);
      attempts.push({ url, how, outcome: err.code === "status" ? `answered ${err.status}` : err.code });
      return err;
    }
  };
  const start = v.url.toString();
  let got = await attempt(start, "the address as entered");
  for (let round = 0; got instanceof ScrapeError && round < 3; round++) {
    const e: ScrapeError = got;
    const u = new URL(start);
    let next: { url: string; how: string; headers?: Record<string, string>; wait?: number } | null = null;
    const swapped = hostSwap(u);
    if (e.code === "status" && !looksLikeBotCheck(e.status, e.headers, e.snippet) && [403, 406, 429, 500, 502, 503, 504].includes(e.status ?? 0) && !tried.has(`${start}|b`)) next = { url: start, how: "again, with a browser's full set of request headers", headers: BROWSER_HEADERS, wait: e.status === 429 || (e.status ?? 0) >= 500 ? 800 : 200 };
    else if ((e.code === "dns" || e.code === "refused" || e.code === "tls" || e.code === "timeout" || e.code === "network") && swapped && !tried.has(`${swapped.toString()}|p`)) next = { url: swapped.toString(), how: swapped.hostname.startsWith("www.") ? "the www. form of the name" : "the name without www." };
    else if ((e.code === "refused" || e.code === "network") && u.protocol === "https:" && !tried.has(`${start.replace(/^https:/, "http:")}|p`)) next = { url: start.replace(/^https:/, "http:"), how: "plain http, because https could not be reached" };
    else if (e.code === "network" && round === 0) next = { url: start, how: "once more, after a cut connection", headers: BROWSER_HEADERS, wait: 400 };
    if (!next) break;
    if (next.wait) await pause(opts.pauseMs ?? next.wait);
    got = await attempt(next.url, next.how, next.headers);
  }
  if (got instanceof ScrapeError) return fail("connect", "Reach the site", got);
  const page = got;
  stage("connect", "Reach the site", "done", `${attempts.length === 1 ? "Answered" : `Answered on attempt ${attempts.length} (${attempts.at(-1)!.how})`}${page.finalUrl !== start ? `; the address leads to ${page.finalUrl}` : ""}.`);

  /* 3 — it is a page, not a check */
  if (looksLikeBotCheck(200, {}, page.html)) return fail("page", "Read the page", new ScrapeError("status", "a challenge page", { status: 200, headers: { "cf-mitigated": "challenge" }, snippet: page.html.slice(0, 2000) }));
  const jsOnly = looksJavaScriptOnly(page.html);
  stage("page", "Read the page", "done", `${Math.round(page.html.length / 1024)} KB of HTML${jsOnly ? "; the page itself is drawn by JavaScript, so only the files it ships can be read" : ""}.`);

  /* 4 — its styles and manifest; each one is best effort */
  /* a font service's stylesheet holds no colours, and its address already names the families: not fetched */
  const fontService = (u: string) => /^https?:\/\/(?:fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|p\.typekit\.net|fonts\.gstatic\.com|use\.fontawesome\.com|kit\.fontawesome\.com)\//i.test(u);
  const sheetUrls = [...new Set([...extractStylesheetLinks(page.html, page.finalUrl, 12), ...extractPreloadedStyles(page.html, page.finalUrl)])].filter((u) => !fontService(u)).slice(0, opts.maxStylesheets ?? 6);
  const sheetOpts = { ...common, maxBytes: opts.maxStylesheetBytes ?? 600_000, allowedContentType: /text\/css|octet-stream|text\/plain/i, accept: "text/css,*/*;q=0.1" };
  const sheets = await Promise.all(sheetUrls.map((href) => fetchHtmlSafely(href, sheetOpts).then((s) => s.html, () => null)));
  const css = sheets.filter((s): s is string => !!s).join("\n");
  let manifest: { theme_color?: unknown; background_color?: unknown; name?: unknown; short_name?: unknown } | null = null;
  const manifestUrl = extractManifestLink(page.html, page.finalUrl);
  if (manifestUrl) {
    try { manifest = JSON.parse((await fetchHtmlSafely(manifestUrl, { ...common, maxBytes: 200_000, allowedContentType: null, accept: "application/manifest+json,application/json,*/*;q=0.1" })).html); } catch { manifest = null; }
  }
  const readSheets = sheets.filter(Boolean).length;
  stage("styles", "Read its styles", sheetUrls.length && !readSheets && !manifest ? "failed" : "done",
    `${sheetUrls.length ? `${readSheets} of ${sheetUrls.length} stylesheet${sheetUrls.length === 1 ? "" : "s"} read` : "The page links no stylesheet"}${manifestUrl ? manifest ? "; web app manifest read" : "; its web app manifest could not be read" : ""}.`);

  /* 5 — the design */
  const a = analyzeBrandHtml(page.html, page.finalUrl, css);
  let seeds = a.seeds;
  let source: SiteAnalysis["source"] = a.source;
  const manifestColour = typeof manifest?.theme_color === "string" ? normalizeHex(manifest.theme_color) : null;
  if (manifestColour && usable(manifestColour) && !seeds.some((s) => s.hex.toLowerCase() === manifestColour)) {
    /* the manifest's theme colour is a declared brand colour: it leads when the page declared none itself */
    if (a.source === "meta") seeds = [seeds[0], { hex: manifestColour, role: "secondary" }, ...seeds.slice(1)].slice(0, 4);
    else { seeds = [{ hex: manifestColour, role: "primary" }, ...seeds].slice(0, 4); source = "manifest"; }
  }
  const fonts = extractFonts(page.html, css);
  const radiusPx = extractButtonRadius(`${css}\n${[...page.html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n")}`);
  const siteName = (typeof manifest?.short_name === "string" && manifest.short_name.trim()) || (typeof manifest?.name === "string" && manifest.name.trim()) || extractSiteName(page.html);
  const found = { ...base, source, seeds, logoUrl: a.logoUrl, fonts, radiusPx, siteName: siteName ? String(siteName).slice(0, 80) : null, finalUrl: page.finalUrl };
  if (!seeds.length) {
    const error = jsOnly
      ? "The site was reached, but its page is drawn by JavaScript in the browser and the files it ships state no brand colour. This tool reads files; it does not run a page's scripts."
      : "The site was reached, but its styles state no usable brand colour (only neutrals, or none).";
    stage("analyse", "Work out the design", "failed", error);
    return { ...found, problem: jsOnly ? "javascript_only" : "no_colours", error, next: a.logoUrl ? ["The site's logo was found — its colours are tried next.", ...ALTERNATIVES] : ALTERNATIVES };
  }
  stage("analyse", "Work out the design", "done", `${seeds.length} colour${seeds.length === 1 ? "" : "s"} from ${source === "meta" ? "the theme colour the page declares" : source === "manifest" ? "the site's web app manifest and its styles" : "its styles"}${fonts.length ? `; typeface ${fonts[0]}` : ""}${radiusPx != null ? `; ${radiusPx}px button corners` : ""}.`);
  return { ...found, ok: true };
}

function normalizeHex(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (!m) return null;
  return m[1].length === 3 ? `#${m[1].split("").map((c) => c + c).join("")}` : t;
}
/** not white, black or a grey: a colour that can lead a palette */
function usable(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max - min >= 24 && max > 24 && min < 240;
}
