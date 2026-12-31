import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { isFailure, requireProject } from "@/lib/guard";
import { validateScrapeUrl } from "@/lib/brandScrapeCore";
import { analyzeWebsite, type SiteAnalysis } from "@/lib/brandSiteAnalysis";

export const dynamic = "force-dynamic";

/**
 * IMPORT A THEME FROM A WEBSITE (Sept 21 follow-up brief).
 *
 * 2026-12-31: the analysis itself moved to lib/brandSiteAnalysis.ts (`analyzeWebsite`) — the stages, the other ways
 * round a failed fetch, what stopped it said as what it is, fonts and button corners beside the colours. This route
 * is the gate, the throttle and the cache around it. The answer keeps the fields it had and adds: fonts, radiusPx,
 * siteName, finalUrl, stages, attempts, problem, next.
 *
 *     POST { url }   → { ok, source: "meta"|"css"|"manifest"|"none", seeds: [{hex, role}], logoUrl, … }
 *                     → { ok: false, error, logoUrl? }   on any failure — never a 500 with
 *                       a stack trace, because "that site couldn't be analyzed" is an
 *                       ordinary, expected outcome (§6: "do not fail the entire
 *                       theme-generation process just because one source can't be
 *                       detected"), not a server error.
 *
 * Gated exactly like `themes`'s POST (`survey.edit`) — this is a Studio
 * authoring tool, not a public endpoint, and reusing that gate means no new
 * auth pattern to reason about. A survey the caller can't edit answers the
 * same 404/403 `themes` would.
 *
 * WHAT THIS ROUTE DOES NOT DO, ON PURPOSE:
 *   - It never returns the page's HTML or CSS to the client — only short,
 *     regex-validated hex-color strings and (at most) one image URL. There
 *     is nothing here for `dangerouslySetInnerHTML` or an XSS payload to
 *     land in, because nothing but colors and a URL crosses the boundary.
 *   - It never calls an external color-scraping API, so there is no
 *     credential of any kind for this route to hold or leak.
 *   - It never runs `generatePalette` itself — that stays client-side,
 *     exactly like the existing logo-detection and brand-hex paths, so this
 *     is one more SOURCE of seed colors feeding the same, already-tested
 *     palette generator, not a second implementation of it.
 *
 * SSRF: the actual guard (DNS-resolve, reject private/reserved ranges,
 * connect to the pinned address, re-validate on every redirect hop) lives in
 * `fetchHtmlSafely` (brandScrapeCore.ts) so it can be unit-tested without a
 * server. This route just calls it with no overrides — the real guard,
 * always on.
 */

/* the page and its files: up to four tries at the page (10 s each at most), then its stylesheets side by side */
export const maxDuration = 60;

/** In-memory, per-process: fine for "don't re-scrape the same site twice in a
 *  minute", not a durable cache — there's no existing KV/cache table in this
 *  codebase to reuse (see the module header for why this is intentionally
 *  the simple option, not a gap). */
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; result: SiteAnalysis }>();

/** A light, in-memory throttle per customer — this route fetches arbitrary
 *  third-party sites, so it's an easy thing to hammer by accident (or on
 *  purpose) without one. Not a substitute for real rate limiting
 *  infrastructure, which this codebase doesn't have yet (see research); good
 *  enough to stop one workspace's misbehaving client from turning this into
 *  an open scraping proxy. */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;
const rateLog = new Map<string, number[]>();
function rateLimited(key: string): boolean {
  const now = Date.now();
  const hits = (rateLog.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  rateLog.set(key, hits);
  return hits.length > RATE_MAX;
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "survey.edit");
  if (isFailure(gate)) return gate.response;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  const rawUrl = typeof body?.url === "string" ? body.url : "";

  const validated = validateScrapeUrl(rawUrl);
  if (!validated.ok) return NextResponse.json({ ...(await analyzeWebsite(rawUrl)), ok: false, error: validated.error }, { status: 422 });

  const cacheKey = `${gate.user.customerId ?? "?"}:${validated.url.toString()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json(cached.result);
  }

  if (rateLimited(gate.user.customerId ?? gate.user.userId)) {
    return NextResponse.json({ ok: false, error: "Too many brand-import requests — try again in a minute." }, { status: 429 });
  }

  const result = await analyzeWebsite(validated.url.toString());
  if (!result.ok) console.warn("[rescript:brand-scrape]", JSON.stringify({ event: "site not analysed", problem: result.problem ?? null, attempts: result.attempts.map((a) => `${a.how}: ${a.outcome}`) }));
  /*
   * ONLY A SUCCESS IS REMEMBERED (2026-12-31). Every answer used to be kept for an hour — so a site that was down
   * for a minute, or one request that hit a fault here, went on answering "Couldn't reach that site." to that
   * workspace for the next hour however often Analyze was pressed.
   */
  if (result.ok) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(cacheKey, { at: Date.now(), result });
  }
  return NextResponse.json(result); // a failed analysis is 200 + ok:false — an ordinary outcome, not a server error
}
