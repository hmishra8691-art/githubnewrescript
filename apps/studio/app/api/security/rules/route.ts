import { NextRequest, NextResponse } from "next/server";
import { loadPolicies } from "@/lib/authServer";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { BASELINE_CHOICES, checkRules, describeRuleChanges, RULE_MINIMUMS, rulesDocument, rulesOf, type SignInRules } from "@/lib/workspace/signInRules";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A WORKSPACE'S OWN SIGN-IN RULES (2026-12-22; lib/workspace/signInRules.ts).
 *
 *   GET                      the rules in force for the workspace, the platform's (the limit of how lenient a
 *                            workspace may be), the smallest values accepted, and the baseline roles on offer
 *   PUT { rules: {...} }     set them. Refused, field by field, when any is looser than the platform's or below
 *                            the minimum. Nothing is stored unless every field passes.
 *   ?workspace=<id>          a platform administrator only
 *
 * WHO. A workspace administrator for their own workspace, a platform administrator for any. The platform's own
 * rules are NOT set here (the workspace with every customer's defaults is edited on the Administration page, by
 * the platform's administrator): this route writes one workspace's document and nothing else.
 *
 * WHEN IT TAKES EFFECT. The policy is read on every request, so a shorter session or a stricter lock applies from
 * the next one. A session that is already older than a new, shorter limit ends at that request. Two-step sign-in for everyone is asked at each person's next
 * sign-in, where those who have not set it up are walked through it.
 */
const PLATFORM_DEFAULT = "00000000-0000-0000-0000-000000000000";
const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

async function facts(workspaceId: string) {
  const [current, platform, raw] = await Promise.all([
    loadPolicies(workspaceId),
    /* what the platform runs on: its own stored document over the built-in defaults, with no workspace laid on top */
    loadPolicies(null),
    platformDb().from("access_settings").select("policy").eq("customer_id", PLATFORM_DEFAULT).maybeSingle(),
  ]);
  return { current, platform, platformRaw: ((raw.data?.policy as Record<string, unknown> | null) ?? {}) };
}

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const f = await facts(scope.workspaceId);
  return noStore({ workspaceId: scope.workspaceId, rules: rulesOf(f.current), platform: rulesOf(f.platform), minimums: RULE_MINIMUMS, baselineChoices: BASELINE_CHOICES });
}

export async function PUT(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as { rules?: Record<string, unknown> } | null;
  const r = body?.rules;
  if (!r || typeof r !== "object") return noStore({ error: "Send { rules: { ... } }." }, 400);

  const f = await facts(scope.workspaceId);
  const before = rulesOf(f.current);
  const platform = rulesOf(f.platform);
  /* a field that was not sent keeps its value; a field that was sent is taken as typed, and checked */
  const pick = <K extends keyof SignInRules>(k: K): SignInRules[K] => (k in r ? (typeof before[k] === "number" ? (r[k] === "" || r[k] === null ? Number.NaN : Number(r[k])) : r[k] === "none" ? null : r[k]) as SignInRules[K] : before[k]);
  const asked: SignInRules = {
    idleMinutes: pick("idleMinutes"), releaseMinutes: pick("releaseMinutes"), maxHours: pick("maxHours"), twoStep: pick("twoStep"),
    lockoutAfter: pick("lockoutAfter"), lockoutMinutes: pick("lockoutMinutes"), baselineRole: pick("baselineRole"),
  };
  const problems = checkRules(asked, platform);
  if (problems.length) return noStore({ error: problems.map((p) => p.error).join(" "), problems, code: "rules_refused" }, 400);

  const changes = describeRuleChanges(before, asked);
  if (!changes.length) return noStore({ ok: true, unchanged: true, rules: before, platform });

  const doc = rulesDocument(asked, f.current, f.platformRaw, f.platform);
  if (doc.rejected.length) return noStore({ error: `${doc.rejected.join(". ")}.`, code: "rules_refused" }, 400);
  const { error } = await platformDb().from("access_settings").upsert({ customer_id: scope.workspaceId, policy: doc.policy, updated_at: new Date().toISOString(), updated_by: user.userId }, { onConflict: "customer_id" });
  if (error) return noStore({ error: error.message }, /does not exist|schema cache/i.test(error.message) ? 503 : 500);

  /* what is in force now is read back, never assumed: the page shows what the next sign-in will meet */
  const after = rulesOf(await loadPolicies(scope.workspaceId));
  await audit({ req, action: "workspace.access_policy_changed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "access_settings", entityId: scope.workspaceId,
    detail: { summary: changes.join("; "), policy: doc.policy, via: "workspace_security" } });
  return noStore({ ok: true, rules: after, platform, changes });
}
