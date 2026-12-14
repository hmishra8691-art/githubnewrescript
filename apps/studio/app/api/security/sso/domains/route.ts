import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { newDomainToken } from "@/lib/sso/domainCheck";
import { applyDomainCheck, domainView, DOMAIN_COLUMNS, type DomainRow } from "@/lib/sso/domainService";
import { parseDomain } from "@/lib/sso/domains";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SINGLE SIGN-ON: A WORKSPACE'S E-MAIL DOMAINS (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 1).
 *
 *   GET                         the workspace's claimed domains, each with the DNS record to publish and its state
 *   POST { domain }             claim a domain: answers with the TXT record to add
 *   POST { action:"check", id } read DNS now; a pending claim whose record is found becomes verified
 *   DELETE ?id=                 withdraw a claim (a verified one too: single sign-on stops trusting that domain)
 *   ?workspace=<id>             a platform administrator only: another workspace
 *
 * WHO. A workspace administrator for their own workspace, a platform administrator for any (lib/workspaceAdmin.ts).
 * Nothing here signs anyone in: no provider can be connected until patch 2. It needs migration 0127.
 */

const MAX_DOMAINS = 20;
const MIGRATION = { error: "Single sign-on needs migration 0127 applied to this database.", code: "migration_required" };
const missing = (m: string) => /sso_domains|schema cache|does not exist/i.test(m);
const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);

  const { data, error } = await platformDb().from("sso_domains").select(DOMAIN_COLUMNS).eq("customer_id", scope.workspaceId).order("created_at", { ascending: true });
  if (error) return noStore(missing(error.message) ? MIGRATION : { error: error.message }, missing(error.message) ? 503 : 500);
  return noStore({ workspaceId: scope.workspaceId, domains: ((data ?? []) as unknown as DomainRow[]).map((r) => domainView(r)) });
}

export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return noStore({ error: "Send the request as JSON." }, 400);
  const db = platformDb();

  if (body.action === "check") {
    const { data, error } = await db.from("sso_domains").select(DOMAIN_COLUMNS).eq("id", String(body.id ?? "")).eq("customer_id", scope.workspaceId).maybeSingle();
    if (error) return noStore(missing(error.message) ? MIGRATION : { error: error.message }, missing(error.message) ? 503 : 500);
    if (!data) return noStore({ error: "No such domain in this workspace." }, 404);
    const out = await applyDomainCheck(data as unknown as DomainRow, { userId: user.userId, sessionId: user.sessionId, req });
    return noStore({ ok: out.row.status === "verified" && !out.row.failing_since, changed: out.changed, message: out.error, domain: domainView(out.row) });
  }

  const parsed = parseDomain(body.domain);
  if (!parsed.ok) return noStore({ error: parsed.error }, 400);
  const { count, error: countErr } = await db.from("sso_domains").select("id", { count: "exact", head: true }).eq("customer_id", scope.workspaceId);
  if (countErr) return noStore(missing(countErr.message) ? MIGRATION : { error: countErr.message }, missing(countErr.message) ? 503 : 500);
  if ((count ?? 0) >= MAX_DOMAINS) return noStore({ error: `A workspace can claim up to ${MAX_DOMAINS} domains. Remove one you no longer use.` }, 409);

  const { data, error } = await db.from("sso_domains")
    .insert({ customer_id: scope.workspaceId, domain: parsed.domain, token: newDomainToken(), created_by: user.userId })
    .select(DOMAIN_COLUMNS).maybeSingle();
  if (error) {
    if (missing(error.message)) return noStore(MIGRATION, 503);
    if (/duplicate key|sso_domains_customer_id_domain_key/i.test(error.message)) return noStore({ error: `${parsed.domain} is already claimed by this workspace.` }, 409);
    return noStore({ error: error.message }, 500);
  }
  const row = data as unknown as DomainRow;
  await audit({ req, action: "sso.domain_claimed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_domain", entityId: row.id, detail: { domain: row.domain } });
  return noStore({ ok: true, domain: domainView(row) }, 201);
}

export async function DELETE(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const url = new URL(req.url);
  const scope = await workspaceAdminScope(user, url.searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const db = platformDb();
  const { data, error } = await db.from("sso_domains").delete().eq("id", url.searchParams.get("id") ?? "").eq("customer_id", scope.workspaceId).select("id, domain, status").maybeSingle();
  if (error) return noStore(missing(error.message) ? MIGRATION : { error: error.message }, missing(error.message) ? 503 : 500);
  if (!data) return noStore({ error: "No such domain in this workspace." }, 404);
  await audit({ req, action: "sso.domain_removed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_domain", entityId: data.id, detail: { domain: data.domain, wasVerified: data.status === "verified" } });
  return noStore({ ok: true });
}
