import { domainToASCII } from "node:url";

/**
 * SINGLE SIGN-ON: WHICH WORKSPACE OWNS WHICH E-MAIL DOMAIN (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 1).
 *
 * A workspace may use single sign-on only for e-mail domains it has proved it controls, by publishing a DNS TXT
 * record ResLens gives it. Everything about that which can be decided without a database or a DNS lookup is here,
 * and tested in `domains.test.ts`: what counts as a domain, which record proves it, and what a check's result does
 * to a claim (including the days of grace before a verified domain that lost its record stops being trusted).
 */

/** the label the record is published under: `_reslens-verify.acme.com` */
export const SSO_TXT_LABEL = "_reslens-verify";
/** what the record's value starts with: `reslens-verify=<token>` */
export const SSO_TXT_PREFIX = "reslens-verify=";
/** a verified domain whose record has been missing this long stops being trusted */
export const SSO_DOMAIN_GRACE_MS = 7 * 24 * 3600_000;

/**
 * Mailbox providers anyone can sign up to. Nobody could publish a record there anyway; they are refused up front so
 * the administrator gets a sentence instead of a claim that waits for ever.
 */
const PUBLIC_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "yahoo.co.uk",
  "yahoo.co.in", "yahoo.in", "ymail.com", "rocketmail.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "gmx.de", "mail.com", "yandex.com", "yandex.ru",
  "zoho.com", "zohomail.com", "qq.com", "163.com", "126.com", "rediffmail.com", "fastmail.com", "hey.com", "tutanota.com",
]);

export type DomainParse = { ok: true; domain: string } | { ok: false; error: string };

/**
 * A domain as it is stored: lower case, ASCII (an internationalised name in its xn-- form), no dot at the end.
 * Accepts what people paste (an address, a URL, "@acme.com") and reduces it to the domain, or says why not.
 */
export function parseDomain(input: unknown): DomainParse {
  let s = String(input ?? "").trim().toLowerCase();
  if (!s) return { ok: false, error: "Enter your e-mail domain, for example acme.com." };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");          // a pasted URL
  if (s.includes("@")) s = s.slice(s.lastIndexOf("@") + 1); // a pasted address, or "@acme.com"
  s = s.split(/[/?#:\s]/)[0].replace(/\.+$/, "");
  const ascii = s ? domainToASCII(s) : "";
  if (!ascii) return { ok: false, error: "That is not a domain name. Enter it like acme.com." };
  if (ascii.length > 253) return { ok: false, error: "That domain name is too long." };
  const labels = ascii.split(".");
  if (labels.length < 2) return { ok: false, error: "Enter the whole domain, for example acme.com." };
  if (!labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return { ok: false, error: "That is not a domain name. Enter it like acme.com." };
  if (/^\d+$/.test(labels[labels.length - 1])) return { ok: false, error: "Enter a domain name, not an address in numbers." };
  if (PUBLIC_MAIL_DOMAINS.has(ascii)) return { ok: false, error: `${ascii} is a public mailbox provider. Single sign-on is for a domain your organisation owns.` };
  return { ok: true, domain: ascii };
}

/** The domain of an e-mail address, as stored; null for anything that is not one address. */
export function domainOfEmail(email: unknown): string | null {
  const s = String(email ?? "").trim().toLowerCase();
  const at = s.lastIndexOf("@");
  if (at <= 0 || at !== s.indexOf("@") || /\s/.test(s)) return null;
  const ascii = domainToASCII(s.slice(at + 1).replace(/\.+$/, ""));
  return ascii && ascii.includes(".") ? ascii : null;
}

/** What the workspace is asked to publish. */
export function txtRecordFor(domain: string, token: string): { name: string; type: "TXT"; value: string } {
  return { name: `${SSO_TXT_LABEL}.${domain}`, type: "TXT", value: `${SSO_TXT_PREFIX}${token}` };
}

/**
 * Whether the TXT records read from DNS prove the claim. A resolver returns each record as its chunks; a long value
 * is split into pieces of 255 bytes, so the chunks are joined before comparing. Quotes and surrounding space that
 * some DNS panels add are ignored; the token itself must match exactly.
 */
export function txtProves(records: readonly (readonly string[] | string)[], token: string): boolean {
  const want = `${SSO_TXT_PREFIX}${token}`;
  return records.some((r) => {
    const v = (typeof r === "string" ? r : r.join("")).trim().replace(/^"+|"+$/g, "").trim();
    return v === want;
  });
}

/** What a DNS lookup found: the record, no record, or no answer (a timeout or a failing name server). */
export type DnsOutcome = "proved" | "absent" | "unknown";

export interface DomainState {
  status: "pending" | "verified" | "lapsed";
  verifiedAt: string | null;
  failingSince: string | null;
}

export interface DomainTransition extends DomainState {
  /** something an administrator should be told and the security log should record */
  event: "verified" | "lost" | "recovered" | null;
}

/**
 * What a check does to a claim.
 *
 *   pending  + proved  -> verified
 *   verified + absent  -> still verified, the clock starts; after SSO_DOMAIN_GRACE_MS without the record -> lapsed
 *   verified + proved  -> the clock is cleared
 *   lapsed   + proved  -> verified again
 *
 * "unknown" changes nothing, in any state: a name server that does not answer is not evidence that the record is
 * gone, and a customer must not lose single sign-on because a resolver timed out.
 */
export function nextDomainState(s: DomainState, outcome: DnsOutcome, now: Date): DomainTransition {
  const iso = now.toISOString();
  if (outcome === "unknown") return { ...s, event: null };
  if (outcome === "proved") {
    if (s.status === "verified") return { status: "verified", verifiedAt: s.verifiedAt ?? iso, failingSince: null, event: s.failingSince ? "recovered" : null };
    return { status: "verified", verifiedAt: iso, failingSince: null, event: "verified" };
  }
  if (s.status !== "verified") return { ...s, event: null };
  const since = s.failingSince ?? iso;
  if (now.getTime() - Date.parse(since) >= SSO_DOMAIN_GRACE_MS) return { status: "lapsed", verifiedAt: s.verifiedAt, failingSince: since, event: "lost" };
  return { status: "verified", verifiedAt: s.verifiedAt, failingSince: since, event: null };
}

/** Days left before a failing verified domain lapses; null when it is not failing. */
export function graceDaysLeft(s: Pick<DomainState, "status" | "failingSince">, now: Date): number | null {
  if (s.status !== "verified" || !s.failingSince) return null;
  return Math.max(0, Math.ceil((Date.parse(s.failingSince) + SSO_DOMAIN_GRACE_MS - now.getTime()) / (24 * 3600_000)));
}
