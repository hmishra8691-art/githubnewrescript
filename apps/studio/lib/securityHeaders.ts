/**
 * THE STUDIO'S BROWSER SECURITY HEADERS AND ITS ORIGIN CHECK (security plan P0 items 5 and 6, 2026-12-12).
 *
 * The respondent app has had a Content-Security-Policy since S0b; the Studio — where the researchers, the data and
 * the administrators are — sent no security header at all, and its API accepted a state-changing request from any
 * origin that could make a browser send the session cookie. Both are closed here, in one module with no imports so
 * the edge middleware can use it and the tests can read every decision.
 *
 * HEADERS, on every page and API response
 *   Strict-Transport-Security   on https only (a browser ignores it over http, and a dev server must stay reachable)
 *   X-Content-Type-Options      nosniff
 *   Referrer-Policy             strict-origin-when-cross-origin
 *   Permissions-Policy          camera, microphone, geolocation and screen capture for the Studio itself and the
 *                               respondent / interviews apps it frames for preview; payment, usb and the rest off
 *   X-Frame-Options + frame-ancestors 'self'   — except under /share and /book, which a client may embed
 *
 * CONTENT-SECURITY-POLICY, in two parts, as in the respondent app
 *   ENFORCED now: object-src 'none', base-uri 'self', form-action 'self' (+ frame-ancestors). None of these can
 *     break a page of an app that submits nothing by form and embeds no plugin.
 *   REPORT-ONLY: the full policy (default-src 'self' and each source the Studio is known to use). The editor uses
 *     inline styles, an embedded preview frame, a code editor and web workers; enforcing a policy nobody has watched
 *     would break them. Violations are POSTed to /api/csp-report, which logs one line each, so a week of use says
 *     what the policy still has to allow. STUDIO_CSP=enforce then enforces the whole policy.
 *
 *   STUDIO_CSP=report    (default) the enforced part + the full policy as Report-Only
 *   STUDIO_CSP=enforce   the full policy enforced
 *   STUDIO_CSP=off       no CSP header (the other headers stay)
 *   STUDIO_CSP_EXTRA     space-separated origins added to connect-src, img-src, media-src and frame-src
 *
 * script-src keeps 'unsafe-inline' and 'unsafe-eval': Next.js 14 writes inline scripts without a nonce unless every
 * page is rendered per request, and the development server evaluates code. So this policy does not stop an injected
 * inline script; what it does is bound where a page may connect, frame and load from. A nonce-based script-src is
 * the next step, after the Next.js upgrade.
 *
 * THE ORIGIN CHECK, on /api/* for POST, PUT, PATCH and DELETE
 *   The session cookie is SameSite=Lax, which already keeps it off a cross-site POST in current browsers. This is the
 *   second lock: a request that SAYS where it came from (an Origin header) and names another site is refused before
 *   any handler runs. A request with no Origin header is let through — a server, a script or the public API's bearer
 *   key sends none, and without a browser there is no ambient cookie to abuse.
 *
 *   Allowed: the Studio's own host (as the request names it), the origins in STUDIO_PUBLIC_URL / NEXT_PUBLIC_STUDIO_URL
 *   / NEXT_PUBLIC_SITE_URL / STUDIO_SANDBOX_URL, and for /api/auth/handoff the AUTH_HANDOFF_ORIGINS.
 *
 *   STUDIO_ORIGIN_CHECK=enforce (default) | report (let through, logged) | off
 */
type Env = Record<string, string | undefined>;

const originOf = (raw: string | undefined | null): string | null => {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
    return /^(https?|wss?):$/.test(u.protocol) ? `${u.protocol}//${u.host}` : null;
  } catch { return null; }
};
const list = (raw: string | undefined): string[] => (raw ?? "").split(/[\s,]+/).map((x) => originOf(x)).filter((x): x is string => !!x);
const uniq = (xs: (string | null | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => !!x))];
const wsOf = (o: string) => o.replace(/^http/, "ws");

export type StudioCspMode = "off" | "report" | "enforce";
export function studioCspMode(env: Env): StudioCspMode {
  const v = (env.STUDIO_CSP ?? "").trim().toLowerCase();
  return v === "off" || v === "enforce" ? v : "report";
}

/** the apps the Studio frames for preview and sign-in handoff */
export function framedApps(env: Env): string[] {
  /* the Studio falls back to this address when the respondent app's is not set (lib/platform.ts), so the preview works on a laptop */
  const runtime = originOf(env.NEXT_PUBLIC_RUNTIME_URL) ?? "http://localhost:3001";
  return uniq([runtime, originOf(env.NEXT_PUBLIC_INTERVIEWS_URL), originOf(env.INTERVIEWS_PUBLIC_URL)]);
}

/** the full policy: what the Studio's pages are known to load, connect to and frame */
export function studioCspDirectives(env: Env, opts: { frameAncestors: boolean; report: boolean }): string[] {
  const extra = list(env.STUDIO_CSP_EXTRA);
  const supa = originOf(env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL);
  const r2 = originOf(env.R2_ENDPOINT ?? (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined));
  const realtime = originOf(env.AI_REALTIME_API_URL);
  const livekit = originOf(env.LIVEKIT_URL);
  const apps = framedApps(env);
  const connect = uniq(["'self'", supa, supa ? wsOf(supa) : null, r2, realtime, livekit, livekit ? wsOf(livekit) : null, ...apps, ...extra]);
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    `img-src 'self' data: blob: https:`,
    `media-src ${uniq(["'self'", "data:", "blob:", "https:"]).join(" ")}`,
    `connect-src ${connect.join(" ")}`,
    `frame-src ${uniq(["'self'", "blob:", ...apps, ...extra]).join(" ")}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(opts.frameAncestors ? ["frame-ancestors 'self'"] : []),
    ...(opts.report ? ["report-uri /api/csp-report"] : []),
  ];
}

/** pages a client may embed in its own site: the shared report and the booking page */
export const EMBEDDABLE = ["/share", "/book"];
const embeddable = (pathname: string) => EMBEDDABLE.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** every security header for one response */
export function studioSecurityHeaders(env: Env, req: { pathname: string; https: boolean }): Record<string, string> {
  const h: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  if (req.https) h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  const apps = framedApps(env).map((o) => `"${o}"`).join(" ");
  const withApps = apps ? `(self ${apps})` : "(self)";
  h["Permissions-Policy"] = [`camera=${withApps}`, `microphone=${withApps}`, `geolocation=${withApps}`, `display-capture=${withApps}`, "payment=()", "usb=()", "serial=()", "bluetooth=()", "midi=()"].join(", ");
  const framable = embeddable(req.pathname);
  if (!framable) h["X-Frame-Options"] = "SAMEORIGIN";
  const mode = studioCspMode(env);
  if (mode === "off") return h;
  if (mode === "enforce") {
    h["Content-Security-Policy"] = studioCspDirectives(env, { frameAncestors: !framable, report: true }).join("; ");
    return h;
  }
  h["Content-Security-Policy"] = ["object-src 'none'", "base-uri 'self'", "form-action 'self'", ...(framable ? [] : ["frame-ancestors 'self'"])].join("; ");
  /* frame-ancestors is not honoured in a report-only policy, so it is left to the enforced one */
  h["Content-Security-Policy-Report-Only"] = studioCspDirectives(env, { frameAncestors: false, report: true }).join("; ");
  return h;
}

/* ------------------------------------------------------------ the origin check */

export type OriginCheckMode = "off" | "report" | "enforce";
export function originCheckMode(env: Env): OriginCheckMode {
  const v = (env.STUDIO_ORIGIN_CHECK ?? "").trim().toLowerCase();
  return v === "off" || v === "report" ? v : "enforce";
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface OriginVerdict { allowed: boolean; /** why, for the log and the tests */ reason: "not_api" | "safe_method" | "no_origin" | "same_host" | "configured" | "handoff" | "off" | "cross_origin" | "report_only"; origin?: string }

/**
 * May this request go on to its handler? `host` is the host the request was sent to (x-forwarded-host, else Host).
 * "null" — what a browser sends from a sandboxed frame or a file — names no site the Studio trusts, so it is refused.
 */
export function originVerdict(env: Env, req: { method: string; pathname: string; origin: string | null; host: string | null }): OriginVerdict {
  if (!req.pathname.startsWith("/api/")) return { allowed: true, reason: "not_api" };
  if (!UNSAFE.has(req.method.toUpperCase())) return { allowed: true, reason: "safe_method" };
  const mode = originCheckMode(env);
  if (mode === "off") return { allowed: true, reason: "off" };
  const raw = (req.origin ?? "").trim();
  if (!raw) return { allowed: true, reason: "no_origin" };
  /* the literal "null" is an origin the browser would not name (a sandboxed frame, a file): never the Studio */
  const origin = raw.toLowerCase() === "null" ? null : originOf(raw);
  const host = (req.host ?? "").trim().toLowerCase();
  if (origin && host && new URL(origin).host.toLowerCase() === host) return { allowed: true, reason: "same_host", origin };
  const own = uniq([originOf(env.STUDIO_PUBLIC_URL), originOf(env.NEXT_PUBLIC_STUDIO_URL), originOf(env.NEXT_PUBLIC_SITE_URL), originOf(env.STUDIO_SANDBOX_URL)]);
  if (origin && own.includes(origin)) return { allowed: true, reason: "configured", origin };
  if (origin && req.pathname.startsWith("/api/auth/handoff") && list(env.AUTH_HANDOFF_ORIGINS).includes(origin)) return { allowed: true, reason: "handoff", origin };
  if (mode === "report") return { allowed: true, reason: "report_only", origin: origin ?? raw };
  return { allowed: false, reason: "cross_origin", origin: origin ?? raw };
}
