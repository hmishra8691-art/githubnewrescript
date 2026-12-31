import { NextRequest, NextResponse } from "next/server";
import { promotable, shareableChoice } from "@rescript/import";
import { audit, isFailure, requireAdmin } from "@/lib/guard";
import { platformPatternStore } from "@/lib/import/lessonsServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SHARED IMPORT PATTERNS — THE ADMINISTRATOR'S GATE (audit roadmap phase 6; migration 0135).
 *
 *   GET   every pattern with how many workspaces settled each choice, and whether it may be approved now
 *   POST  { key, action: "approve" | "reject" | "retire", choice?, note? }
 *
 * A platform administrator only. Approval is also refused by the database unless three workspaces voted and three
 * quarters chose the approved choice; this route says why before it gets that far. Nothing here shows which
 * workspace voted for what: the tables do not hold it.
 */
const headers = { "cache-control": "no-store" };

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (isFailure(admin)) return admin.response;
  const tallies = await platformPatternStore().tallies();
  return NextResponse.json({ patterns: tallies.map((t) => ({ ...t, gate: promotable({ ...t, status: "candidate" }) })) }, { headers });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (isFailure(admin)) return admin.response;
  const body = (await req.json().catch(() => null)) as { key?: unknown; action?: unknown; choice?: unknown; note?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key : "";
  const action = body?.action === "approve" || body?.action === "reject" || body?.action === "retire" ? body.action : null;
  const choice = typeof body?.choice === "string" ? body.choice : null;
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) || null : null;
  if (!key || !action) return NextResponse.json({ error: "Give the pattern's key and an action: approve, reject or retire." }, { status: 400, headers });
  const store = platformPatternStore();
  if (action === "approve") {
    const t = (await store.tallies()).find((x) => x.key === key);
    if (!t) return NextResponse.json({ error: "No such pattern." }, { status: 404, headers });
    const gate = promotable({ ...t, status: "candidate" });
    if (!gate.ok) return NextResponse.json({ error: `This cannot be approved yet: ${gate.why}.` }, { status: 409, headers });
    if (!choice || !shareableChoice(choice) || choice !== gate.choice) return NextResponse.json({ error: `The choice the workspaces settled on is ${gate.choice}; approve that one.` }, { status: 409, headers });
  }
  const r = await store.decide(key, action, choice, admin.userId, note);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409, headers });
  await audit({ req, action: "platform.pattern_decided", userId: admin.userId, sessionId: admin.sessionId, customerId: null, entity: "platform_pattern", entityId: null, detail: { key, action, choice, status: r.status } });
  return NextResponse.json({ ok: true, status: r.status }, { headers });
}
