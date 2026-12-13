import { NextRequest, NextResponse } from "next/server";
import { SurveyDefinition } from "@rescript/schema";
import { EXPORT_FORMATS, exportSurvey, verifyExport, type ExportFormat } from "@rescript/import";
import { audit, isFailure, requireProject } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * EXPORT FOR ANOTHER PLATFORM (I10). POST { definition, format: "qsf" | "decipher" | "triples" } → the file as
 * text, what was written, the list of everything that is NOT in the file or is there in a weaker form, and the
 * result of reading the file back with this platform's own importer.
 *
 * Like the Word and JSON export beside it, the definition comes from the editor (what is on screen, which also
 * lets the sandbox export) and is parsed against the schema before anything is written. The answer is JSON, not a
 * download, because the loss list has to be read before the file is used. The export is recorded in the audit log.
 */
const MAX_BYTES = 8 * 1024 * 1024;

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return NextResponse.json({ error: "that definition is too large to export" }, { status: 413 });
  let payload: { definition?: unknown; format?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > MAX_BYTES) return NextResponse.json({ error: "that definition is too large to export" }, { status: 413 });
    payload = JSON.parse(raw);
  } catch { return NextResponse.json({ error: "body must be JSON" }, { status: 400 }); }
  const format = EXPORT_FORMATS.find((f) => f.id === payload?.format)?.id as ExportFormat | undefined;
  if (!format) return NextResponse.json({ error: `format must be one of ${EXPORT_FORMATS.map((f) => f.id).join(", ")}` }, { status: 400 });
  const parsed = SurveyDefinition.safeParse(payload?.definition);
  if (!parsed.success) {
    return NextResponse.json({ error: "the survey definition is not valid, so it cannot be exported", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) }, { status: 400 });
  }
  const out = exportSurvey(parsed.data, format);
  const check = await verifyExport(parsed.data, out).catch((e) => ({ readable: false, questions: { sent: 0, readBack: 0, same: 0 }, differences: [`The read-back could not run: ${(e as Error).message}`], sentence: "The file was written; reading it back failed." }));
  await audit({ req,
    action: "survey.exported", userId: gate.user.userId, sessionId: gate.user.sessionId,
    surveyId: params.id, customerId: gate.user.customerId, entity: "survey", entityId: params.id,
    detail: { format, version: parsed.data.meta.version, questions: out.written.questions, lost: out.losses.filter((l) => l.kind === "lost").length, weaker: out.losses.filter((l) => l.kind === "weaker").length },
  });
  return NextResponse.json({ ok: true, export: out, check }, { headers: { "cache-control": "no-store" } });
}
