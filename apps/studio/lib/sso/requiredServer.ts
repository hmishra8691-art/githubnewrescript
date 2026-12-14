import "server-only";
import { platformDb } from "@/lib/db";
import { passwordRule, type BreakGlassCandidate, type PasswordRule } from "./required";

/**
 * SINGLE SIGN-ON REQUIRED, AGAINST THE DATABASE (2026-12-14; patch 3). The rules themselves are in `required.ts`.
 *
 * WHEN A READ FAILS. Whether the workspace requires single sign-on is one read; if that read fails (or its table
 * is not there yet) the password is treated as allowed, because nothing is known and refusing would lock every
 * workspace out on a database hiccup. Once the workspace is KNOWN to require it, a failed read of the rest counts
 * against the password: the account is treated as an ordinary member, who still has single sign-on to use.
 */

const OPEN: PasswordRule = { allowed: true, breakGlass: false, guest: false, twoStep: false };

export async function passwordRuleFor(account: { id: string; email: string | null; customer_id: string | null }): Promise<PasswordRule> {
  if (!account.customer_id) return OPEN;
  const db = platformDb();
  const conn = await db.from("sso_connections").select("mode, guests_may_use_password").eq("customer_id", account.customer_id).maybeSingle();
  if (conn.error) {
    if (!/sso_connections|schema cache|does not exist/i.test(conn.error.message)) console.error("[rescript:sso] the workspace's sign-in rule could not be read; the password was allowed", { error: conn.error.message });
    return OPEN;
  }
  if (!conn.data) return OPEN;
  const mode = conn.data.mode as "off" | "allowed" | "required";
  /* read in every state: a break-glass account is asked for two-step sign-in from the day it is chosen */
  const flag = await db.from("profiles").select("sso_break_glass").eq("id", account.id).maybeSingle();
  const breakGlass = !flag.error && flag.data?.sso_break_glass === true;
  if (mode !== "required") return passwordRule({ mode, email: account.email, verifiedDomains: [], breakGlass, guestsMayUsePassword: true });
  const domains = await db.from("sso_domains").select("domain").eq("customer_id", account.customer_id).eq("status", "verified");
  if (domains.error) console.error("[rescript:sso] verified domains could not be read", { error: domains.error.message });
  return passwordRule({
    mode: "required", email: account.email,
    /* unread domains: hold the account to single sign-on rather than let it through as a guest */
    verifiedDomains: domains.error ? [String(account.email ?? "").split("@").pop()!.toLowerCase()] : (domains.data ?? []).map((d) => String(d.domain)),
    breakGlass,
    guestsMayUsePassword: conn.data.guests_may_use_password !== false,
  });
}

/** Whether an address with no account belongs to a domain whose workspace requires single sign-on. Public knowledge: the sign-in page asks the same thing. */
export async function domainRequiresSso(domain: string | null): Promise<boolean> {
  if (!domain) return false;
  try {
    const db = platformDb();
    const { data: owner } = await db.from("sso_domains").select("customer_id").eq("domain", domain).eq("status", "verified").maybeSingle();
    if (!owner?.customer_id) return false;
    const { data } = await db.from("sso_connections").select("mode").eq("customer_id", owner.customer_id).maybeSingle();
    return data?.mode === "required";
  } catch { return false; }
}

/**
 * The accounts that are, or could be, break-glass accounts of a workspace: its workspace administrators, plus
 * anyone still flagged who is no longer one (so the page can show why they would not work).
 */
export async function breakGlassCandidates(workspaceId: string): Promise<{ rows: (BreakGlassCandidate & { email: string | null })[]; error: string | null; migration: boolean }> {
  const db = platformDb();
  const { data, error } = await db.from("profiles").select("id, full_name, email, status, workspace_admin, sso_break_glass")
    .eq("customer_id", workspaceId).or("workspace_admin.eq.true,sso_break_glass.eq.true").order("full_name");
  if (error) return { rows: [], error: error.message, migration: /sso_break_glass|workspace_admin|schema cache|does not exist/i.test(error.message) };
  const ids = (data ?? []).map((p) => String(p.id));
  const enrolled = new Set<string>();
  if (ids.length) {
    const mfa = await db.from("user_mfa").select("user_id").in("user_id", ids);
    /* a table that cannot be read means nobody is known to have two-step sign-in: the switch is refused, which is the safe side */
    for (const m of mfa.data ?? []) enrolled.add(String(m.user_id));
  }
  return {
    error: null, migration: false,
    rows: (data ?? []).map((p) => ({
      userId: String(p.id), name: String(p.full_name ?? "") || String(p.email ?? ""), email: (p.email as string | null) ?? null, status: String(p.status ?? ""),
      workspaceAdmin: p.workspace_admin === true, breakGlass: p.sso_break_glass === true, hasTwoStep: enrolled.has(String(p.id)),
    })),
  };
}
