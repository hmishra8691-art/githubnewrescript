import { resolveTxt } from "node:dns/promises";
import { randomBytes } from "node:crypto";
import { SSO_TXT_LABEL, txtProves, type DnsOutcome } from "./domains.ts";

/**
 * The DNS half of a domain claim (lib/sso/domains.ts holds the rules). One lookup of the TXT records at
 * `_reslens-verify.<domain>`, with a time limit, reduced to: the record is there, it is not, or nobody answered.
 */

const LOOKUP_MS = 6000;
/** resolver errors that mean "there is no such record", as opposed to "the lookup failed" */
const ABSENT = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN", "NOTFOUND", "ENONAME"]);

export type TxtResolver = (name: string) => Promise<string[][]>;

export async function checkDomain(domain: string, token: string, resolve: TxtResolver = resolveTxt): Promise<{ outcome: DnsOutcome; error: string | null }> {
  const name = `${SSO_TXT_LABEL}.${domain}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      resolve(name),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("the DNS lookup timed out"), { code: "ETIMEOUT" })), LOOKUP_MS); }),
    ]);
    if (txtProves(records, token)) return { outcome: "proved", error: null };
    return { outcome: "absent", error: records.length ? `A TXT record exists at ${name}, but its value is not the one shown here.` : `No TXT record was found at ${name}.` };
  } catch (e) {
    const code = String((e as { code?: string }).code ?? "");
    if (ABSENT.has(code)) return { outcome: "absent", error: `No TXT record was found at ${name}.` };
    return { outcome: "unknown", error: `The DNS lookup did not complete (${code || (e as Error).message}). Nothing was changed; try again.` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 43 characters of base64url: unguessable, and short enough to paste into any DNS panel. */
export function newDomainToken(): string {
  return randomBytes(32).toString("base64url");
}
