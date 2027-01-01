import { mobileReadiness, type MobileReadiness } from "@rescript/engine";
import type { SurveyDefinition } from "@rescript/schema";

/**
 * PHONES AND UPLOADS, FOR INTELLIGENT MODE — FACTS, COMPUTED PER REQUEST (2027-01-01).
 *
 * Asked "will this survey work on mobile?" or "why are image uploads failing?", a language model will answer from
 * what surveys in general are like — and can say "fixed" or "tested on iPhone" about things nobody did. So a
 * request about phones or uploads carries this block instead of a static guide: what the respondent app DOES on a
 * phone (rules that are measured in the repository), what the engine's own check found in THIS survey
 * (`mobileReadiness`), and what the database recorded about THIS survey's recent uploads, with the store's own
 * words. The block ends by saying what Intelligent Mode can and cannot do, and that it may not claim a test.
 */

/** English, Hinglish and Devanagari — the product's users write all three */
export function mobileIntent(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(mobile|phones?|smartphones?|iphone|ios|android|tablets?|ipad|responsive|small screens?|touch ?screens?|portrait|landscape|viewport)\b/.test(t)) return true;
  if (/मोबाइल|फोन|फ़ोन|टैबलेट/.test(text)) return true;
  if (/\b(upload|uploads|uploading|uploaded)\b/.test(t) && /\b(fail|fails|failed|failing|not working|doesn'?t work|does not work|error|stuck|broken|nahi|nahin)\b/.test(t)) return true;
  if (/अपलोड/.test(text) && /नहीं|फेल|त्रुटि|एरर/.test(text)) return true;
  return /\bcors\b/.test(t);
}

/** what the database holds about this survey's recent uploads — read by the route, summarised here */
export interface UploadHealth { days: number; stored: number; failed: number; pending: number; reasons: { reason: string; count: number }[] }

export function uploadHealthOf(rows: { status?: string | null; error?: string | null }[], days: number): UploadHealth {
  const h: UploadHealth = { days, stored: 0, failed: 0, pending: 0, reasons: [] };
  const why = new Map<string, number>();
  for (const r of rows) {
    if (r.status === "stored") h.stored++;
    else if (r.status === "failed") h.failed++;
    else h.pending++;
    const e = (r.error ?? "").trim();
    if (e && r.status !== "stored") why.set(e.slice(0, 180), (why.get(e.slice(0, 180)) ?? 0) + 1);
  }
  h.reasons = [...why.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count).slice(0, 5);
  return h;
}

const RULES = [
  "A numbered scale (Likelihood, NPS) is measured: if its points fit on one line it is horizontal with the end labels under the two ends; if not, it is one point per row, in the configured order, each label beside its value. It never wraps onto several lines.",
  "A grid (single, multi, Likert, rating) is one card per row on a phone, each card listing its options. A semantic differential is one card per pair: the two poles above, the points in one line beneath.",
  "Controls are at least 44px on touch screens; text fields are at least 16px so an iPhone does not zoom; long words wrap inside the question.",
  "An uploaded file goes from the browser straight to storage. When the browser cannot reach storage (the storage bucket's CORS policy does not list the page's address), a file of 4 MB or less is carried by the platform instead; a larger one fails until an administrator adds the address to the bucket's CORS policy.",
];

export function mobileBlock(def: SurveyDefinition, uploads: UploadHealth | null, readiness: MobileReadiness = mobileReadiness(def)): string {
  const lines: string[] = [];
  lines.push("PHONES AND UPLOADS — FACTS FOR THIS REQUEST (computed by the platform; state these, and nothing about phones or uploads that is not here).");
  lines.push("How the respondent app draws a survey on a phone:");
  for (const r of RULES) lines.push(`- ${r}`);
  lines.push(`The engine's phone check of THIS survey (${readiness.questions} questions read; ${readiness.counts.problem} problem, ${readiness.counts.advice} advice, ${readiness.counts.info} note):`);
  if (!readiness.findings.length) lines.push("- nothing found: no question here is changed by the phone rules or is laborious on a phone by this check.");
  for (const f of readiness.findings.slice(0, 30)) lines.push(`- ${f.severity.toUpperCase()}: ${f.message}`);
  if (readiness.findings.length > 30) lines.push(`- … and ${readiness.findings.length - 30} more`);
  if (uploads) {
    lines.push(`Uploads recorded for THIS survey in the last ${uploads.days} days: ${uploads.stored} stored, ${uploads.failed} failed, ${uploads.pending} never finished.`);
    for (const r of uploads.reasons) lines.push(`- ${r.count} × the store's recorded reason: "${r.reason}"`);
    if (uploads.failed + uploads.pending > 0 && !uploads.reasons.length) lines.push("- no reason was recorded for the ones that did not finish (a closed tab leaves none).");
  } else {
    lines.push("Uploads: the upload records of this survey could not be read for this request — say so if asked; do not guess.");
  }
  lines.push("What you can do: change the survey with your normal actions (split a large grid, shorten a scale, switch a long list to a searchable dropdown, add labels to option images, remove a fixed width from question text), and explain the facts above.");
  lines.push("What you cannot do, and must say when asked: you cannot change the platform's code or storage settings, open the survey on a device, or run a test. Never say a problem is fixed, verified or tested on a phone. A measured audit of every question type at nine widths is run by the platform team (scripts/mobile-survey-audit.mjs); a storage bucket's CORS policy is changed by an administrator in the storage provider's console.");
  return lines.join("\n");
}
