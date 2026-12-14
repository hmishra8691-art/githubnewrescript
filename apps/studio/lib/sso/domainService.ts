import "server-only";
import { platformDb } from "@/lib/db";
import { audit } from "@/lib/guard";
import { checkDomain } from "./domainCheck";
import { graceDaysLeft, nextDomainState, txtRecordFor, type DomainState } from "./domains";

/**
 * Applying a DNS check to a stored claim (single sign-on, patch 1). Used by "Check now" on the setup API and by the
 * daily job. The rules are in domains.ts; this reads DNS, writes the row and records what changed.
 */

export interface DomainRow {
  id: string; customer_id: string; domain: string; token: string;
  status: "pending" | "verified" | "lapsed";
  verified_at: string | null; last_checked_at: string | null; failing_since: string | null; last_error: string | null;
  created_at: string;
}
export const DOMAIN_COLUMNS = "id, customer_id, domain, token, status, verified_at, last_checked_at, failing_since, last_error, created_at";

/** A claim as the setup screen shows it: what to publish, where it stands, and how long is left when it is failing. */
export function domainView(r: DomainRow, now = new Date()) {
  return {
    id: r.id, domain: r.domain, status: r.status,
    record: txtRecordFor(r.domain, r.token),
    verifiedAt: r.verified_at, lastCheckedAt: r.last_checked_at,
    failingSince: r.failing_since,
    graceDaysLeft: graceDaysLeft({ status: r.status, failingSince: r.failing_since }, now),
    lastError: r.last_error, claimedAt: r.created_at,
  };
}

export async function applyDomainCheck(row: DomainRow, by: { userId: string | null; sessionId?: string | null; req?: { headers: { get(n: string): string | null } } }): Promise<{ row: DomainRow; changed: "verified" | "lost" | "recovered" | null; error: string | null }> {
  const db = platformDb();
  const now = new Date();
  const check = await checkDomain(row.domain, row.token);
  const before: DomainState = { status: row.status, verifiedAt: row.verified_at, failingSince: row.failing_since };
  const next = nextDomainState(before, check.outcome, now);
  const patch = {
    status: next.status, verified_at: next.verifiedAt, failing_since: next.failingSince,
    last_checked_at: now.toISOString(), last_error: check.outcome === "proved" ? null : check.error,
  };
  const { data, error } = await db.from("sso_domains").update(patch).eq("id", row.id).select(DOMAIN_COLUMNS).maybeSingle();
  if (error) {
    /* the one refusal that is an answer, not a fault: another workspace already holds this domain as verified */
    if (/sso_domains_verified_once|duplicate key/i.test(error.message)) {
      const msg = "This domain is already verified for another workspace. If it is yours, ask that workspace to remove it, or contact support.";
      await db.from("sso_domains").update({ last_checked_at: now.toISOString(), last_error: msg }).eq("id", row.id);
      return { row: { ...row, last_checked_at: now.toISOString(), last_error: msg }, changed: null, error: msg };
    }
    return { row, changed: null, error: error.message };
  }
  const saved = (data as unknown as DomainRow | null) ?? { ...row, ...patch };
  if (next.event === "verified") {
    await audit({ action: "sso.domain_verified", userId: by.userId, sessionId: by.sessionId ?? null, customerId: row.customer_id, entity: "sso_domain", entityId: row.id, req: by.req, detail: { domain: row.domain, ...(before.status === "lapsed" ? { again: true } : {}) } });
  } else if (next.event === "lost") {
    await audit({ action: "sso.domain_lost", userId: null, customerId: row.customer_id, entity: "sso_domain", entityId: row.id, detail: { domain: row.domain, since: next.failingSince } });
  }
  return { row: saved, changed: next.event, error: check.outcome === "proved" ? null : check.error };
}
