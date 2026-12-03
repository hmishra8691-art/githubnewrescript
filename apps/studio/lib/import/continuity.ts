import { SurveyDefinition } from "@rescript/schema";
import { applyContinuityFixes, continuityCrosswalk, continuityReport, detectFormat, legacyTableFrom, mapCanonical, readSource, waveBookOfDefinition, waveBookOfTable, type ContinuityFix, type ContinuityReport, type WaveBook } from "@rescript/import";

/**
 * TRACKER CONTINUITY (I7), the part between the upload and the report. The earlier wave is whatever the tracker's
 * owner has: its data file (CSV or workbook, with a codebook sheet when there is one) or its questionnaire in any
 * format the importer reads. Nothing is stored and no database is read: the survey is the one the editor sends.
 */
export const CONTINUITY_MAX_BYTES = 25 * 1024 * 1024;
export const CONTINUITY_MAX_DEFINITION = 8 * 1024 * 1024;

export async function earlierWave(bytes: Uint8Array, fileName: string): Promise<{ book: WaveBook; read: string } | { error: string }> {
  const d = detectFormat(bytes, fileName);
  if (d.format === "csv" || d.format === "xlsx") {
    const table = await legacyTableFrom(bytes, fileName);
    if (!("error" in table)) {
      /* a workbook can also be a questionnaire laid out in rows; a data file has many rows under few header names */
      const book = waveBookOfTable(table);
      const labelled = book.variables.filter((v) => v.label || v.values.length).length;
      if (book.variables.length) return { book, read: `${fileName}: a data file with ${book.variables.length} variable${book.variables.length === 1 ? "" : "s"} over ${table.rows.length} row${table.rows.length === 1 ? "" : "s"}${labelled ? `, ${labelled} with labels` : ", without a codebook (names and codes only)"}` };
    }
  }
  /* an earlier wave that ran here: this platform's own survey JSON */
  if (d.format === "json" && d.platform === "rescript") {
    const own = readDefinition(new TextDecoder().decode(bytes));
    if ("error" in own) return { error: `${fileName} looks like a survey from this platform but could not be read: ${own.error.replace(/“definition”/g, "the file")}` };
    const book = waveBookOfDefinition(own);
    return { book, read: `${fileName}: a questionnaire (${d.label}) with ${book.variables.length} variable${book.variables.length === 1 ? "" : "s"}` };
  }
  const src = await readSource(bytes, fileName);
  if (!src.canonical) return { error: `${fileName} could not be read as a data file or a questionnaire (${d.label}). Upload the earlier wave's data as CSV or Excel, or its questionnaire as an export from the platform it ran on.` };
  const mapped = mapCanonical(src.canonical, { surveyId: "earlier_wave" });
  if (!mapped.def) return { error: `${fileName} was read as ${d.label} but its questionnaire could not be rebuilt, so there is nothing to compare with.` };
  const book = waveBookOfDefinition(mapped.def);
  if (!book.variables.length) return { error: `${fileName} was read as ${d.label} and no question was found in it, so there is nothing to compare with.` };
  return { book, read: `${fileName}: a questionnaire (${d.label}) with ${book.variables.length} variable${book.variables.length === 1 ? "" : "s"}` };
}

export function readDefinition(raw: unknown): SurveyDefinition | { error: string } {
  if (typeof raw !== "string" || !raw) return { error: "Send the survey being checked as “definition”." };
  if (raw.length > CONTINUITY_MAX_DEFINITION) return { error: "The survey is too large to check here." };
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { error: "“definition” is not JSON." }; }
  const p = SurveyDefinition.safeParse(json);
  return p.success ? p.data : { error: `“definition” is not a survey: ${p.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
}

const FIX_TYPES = new Set(["rename_variable", "recode_options"]);
export function readFixes(raw: unknown): ContinuityFix[] | { error: string } {
  if (typeof raw !== "string") return { error: "Send the fixes to apply as “apply”." };
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { error: "“apply” is not JSON." }; }
  if (!Array.isArray(json) || json.length > 500) return { error: "“apply” must be a list of fixes." };
  const ok = json.every((f) => f && typeof f === "object" && FIX_TYPES.has((f as { type?: string }).type ?? "")
    && ((f as ContinuityFix).type === "rename_variable" ? typeof (f as { from?: unknown }).from === "string" && typeof (f as { to?: unknown }).to === "string"
      : typeof (f as { questionId?: unknown }).questionId === "string" && Array.isArray((f as { codes?: unknown }).codes) && (f as { codes: unknown[] }).codes.every((c) => c && typeof (c as { from?: unknown }).from === "string" && typeof (c as { to?: unknown }).to === "string")));
  return ok ? (json as ContinuityFix[]) : { error: "“apply” holds something that is not a continuity fix." };
}

export interface ContinuityAnswer { ok: true; read: string; report: ContinuityReport; crosswalk: string[][]; applied?: { definition: SurveyDefinition; applied: string[]; refused: { reason: string; what: string }[]; needsReview: string[] } }

/** the report; with `fixes`, the survey with them applied and the report run again on the result */
export function continuityAnswer(wave: { book: WaveBook; read: string }, def: SurveyDefinition, fixes?: ContinuityFix[]): ContinuityAnswer {
  if (!fixes) { const report = continuityReport(wave.book, def); return { ok: true, read: wave.read, report, crosswalk: continuityCrosswalk(report) }; }
  /* only fixes this comparison itself proposes are applied: a fix is not taken on the caller's word */
  const offered = continuityReport(wave.book, def).fixes;
  const key = (f: ContinuityFix) => (f.type === "rename_variable" ? `r:${f.from}>${f.to}` : `c:${f.questionId}:${f.codes.map((c) => `${c.from}>${c.to}`).join(",")}`);
  const allowed = new Map(offered.map((f) => [key(f), f]));
  const chosen = fixes.map((f) => allowed.get(key(f))).filter((f): f is ContinuityFix => !!f);
  const out = applyContinuityFixes(def, chosen);
  const report = continuityReport(wave.book, out.def);
  const unknown = fixes.length - chosen.length;
  return { ok: true, read: wave.read, report, crosswalk: continuityCrosswalk(report), applied: { definition: out.def, applied: out.applied, needsReview: out.needsReview,
    refused: [...out.refused.map((r) => ({ reason: r.reason, what: r.fix.type === "rename_variable" ? `rename ${r.fix.from} to ${r.fix.to}` : `recode ${r.fix.questionCode}` })), ...(unknown ? [{ reason: "not one of the fixes this comparison proposes", what: `${unknown} fix${unknown === 1 ? "" : "es"}` }] : [])] } };
}
