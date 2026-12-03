import { fingerprint, plainText, type CanonicalSurvey } from "./canonical.js";
import { detectFormat } from "./detect.js";
import { readSource } from "./sources.js";
import { mapCanonical } from "./map.js";
import { buildReport, workload } from "./report.js";

/**
 * PORTFOLIO MIGRATION (Level 5 roadmap I8, Phase 3 — 2026-12-03).
 *
 * A team that changes platform does not move one survey. It moves a folder of them: this year's trackers and last
 * year's, three versions of the same screener, a few one-offs with custom scripts. Importing them one by one hides
 * the questions that matter before starting: how much is there, what comes across cleanly, what needs a person, and
 * which files are the same questionnaire twice.
 *
 *   assessFile      one file read and mapped with the importer itself (nothing is created or kept): what it is,
 *                   how much is in it, how it would come across, and a tier:
 *                     ready        imports with nothing to review
 *                     review       imports, with items a person must look at
 *                     rebuild      a large part has no equivalent and would have to be rebuilt
 *                     unreadable   could not be read as a questionnaire
 *   planPortfolio   the folder as a whole: exact duplicates (the same bytes), families (files that are versions or
 *                   waves of one questionnaire, by the share of question texts they have in common), questions
 *                   that recur across unrelated surveys, the hours of checking it adds up to, and an order
 *
 * THE HOURS ARE A PLANNING ESTIMATE from the stated rates in `PORTFOLIO_RATES` (minutes per item of each kind), not
 * a measurement. Every count beside them is the importer's own. Pure apart from reading the bytes.
 */
export const PORTFOLIO_RATES = {
  /** minutes to check one question, by how it came across */
  perQuestion: { confirmed: 0.5, high: 0.5, review: 4, ambiguous: 8, unsupported: 20 },
  /** minutes per piece of custom logic or script to re-create or review */
  perCustomLogic: 30,
  /** minutes per survey for a test run through and sign-off */
  perSurvey: 30,
  /** files sharing at least this share of question texts are one family */
  familyAbove: 0.6,
  /** a question in at least this many unrelated surveys is listed as recurring */
  recurringIn: 3,
  /** above this share of questions without an equivalent, the survey is a rebuild */
  rebuildAbove: 0.25,
} as const;

export type PortfolioTier = "ready" | "review" | "rebuild" | "unreadable";
export interface PortfolioEntry {
  fileName: string; sizeBytes: number; fingerprint: string;
  label: string; platform: string; format: string;
  title: string | null;
  tier: PortfolioTier; why: string;
  questions: number; logicRules: number; customLogic: number; quotas: number; loops: number;
  /** questions by how they came across: confirmed, high, review, ambiguous, unsupported */
  confidence: Record<string, number>;
  reviewItems: number; highRisks: number;
  /** null when no survey could be built to validate */
  deployable: boolean | null;
  minutes: number;
  /** each question's text, shortened, with a key for comparing files (at most 400) */
  texts: { k: string; t: string }[];
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const norm = (s: string | undefined) => plainText(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function textsOf(c: CanonicalSurvey): PortfolioEntry["texts"] {
  const out: PortfolioEntry["texts"] = [], seen = new Set<string>();
  for (const q of c.questions) {
    const t = norm(q.text);
    /* very short texts ("age", "other") would join unrelated surveys */
    if (t.length < 12 || seen.has(t)) continue;
    seen.add(t);
    out.push({ k: hash(t), t: t.length > 90 ? `${t.slice(0, 87)}…` : t });
    if (out.length >= 400) break;
  }
  return out;
}

export async function assessFile(bytes: Uint8Array, fileName: string): Promise<PortfolioEntry> {
  const d = detectFormat(bytes, fileName);
  const base = { fileName, sizeBytes: bytes.length, fingerprint: fingerprint(bytes), label: d.label, platform: String(d.platform), format: String(d.format) };
  const empty = { title: null, questions: 0, logicRules: 0, customLogic: 0, quotas: 0, loops: 0, confidence: {}, reviewItems: 0, highRisks: 0, deployable: null, minutes: 0, texts: [] };
  let read: Awaited<ReturnType<typeof readSource>>;
  try { read = await readSource(bytes, fileName); }
  catch (e) { return { ...base, ...empty, tier: "unreadable", why: `It could not be read: ${(e as Error).message}.` }; }
  const c = read.canonical;
  if (!c || !c.questions.length) {
    const said = read.issues[0]?.message;
    return { ...base, ...empty, tier: "unreadable", why: c ? "It was read, and no question was found in it." : said ? `It could not be read as a questionnaire: ${said}` : `It is ${d.label}, which is not a questionnaire the importer reads.` };
  }
  const result = mapCanonical(c, { surveyId: "portfolio_preview" });
  const report = buildReport(d, c, result, "full");
  const w = workload(c);
  const conf = report.confidence ?? {};
  const questions = report.detected.questions;
  const unsupported = (conf.unsupported ?? 0) + 0;
  /* the importer classes the questions it CREATED, which can be more than the source's (one source grid can become two) */
  const classed = Object.values(conf).reduce((a, b) => a + b, 0);
  const R = PORTFOLIO_RATES;
  const minutes = Math.round(Object.entries(R.perQuestion).reduce((m, [k, rate]) => m + (conf[k] ?? 0) * rate, 0) + w.customLogic * R.perCustomLogic + R.perSurvey);
  const deployable = report.validation ? report.validation.deployable : null;
  const needsLook = (conf.review ?? 0) + (conf.ambiguous ?? 0);
  let tier: PortfolioTier, why: string;
  if (!result.def) { tier = "rebuild"; why = "The importer read it but could not build a survey from it."; }
  else if (classed > 0 && unsupported / classed > R.rebuildAbove) { tier = "rebuild"; why = `${s(unsupported, "question")} of ${classed} ${unsupported === 1 ? "has" : "have"} no equivalent here and would be rebuilt by hand.`; }
  else if (!needsLook && !unsupported && !w.customLogic && !report.review.length && deployable !== false) { tier = "ready"; why = `All ${s(questions, "question")} came across with nothing to review.`; }
  else {
    tier = "review";
    const parts = [needsLook ? `${s(needsLook, "question")} to check` : "", unsupported ? `${unsupported} without an equivalent` : "", w.customLogic ? `${s(w.customLogic, "piece", "pieces")} of custom logic` : "", !needsLook && !unsupported && !w.customLogic && report.review.length ? `${s(report.review.length, "item")} to review` : "", deployable === false ? "it does not pass validation yet" : ""].filter(Boolean);
    why = `It imports, with ${parts.join(", ") || "items to review"}.`;
  }
  return {
    ...base, title: c.source.title ?? null, tier, why, questions, logicRules: w.logicRules, customLogic: w.customLogic, quotas: report.detected.quotas, loops: report.detected.loops,
    confidence: conf, reviewItems: report.review.length, highRisks: report.risks.high.length, deployable, minutes, texts: textsOf(c),
  };
}

export interface PortfolioFamily { id: string; name: string; files: string[]; overlap: number; note: string }
export interface PortfolioStep { order: number; fileName: string; tier: PortfolioTier; family: string | null; action: string }
export interface PortfolioPlan {
  files: number;
  byTier: Record<PortfolioTier, number>;
  duplicates: { keep: string; same: string[] }[];
  families: PortfolioFamily[];
  /** question texts found in several unrelated surveys: candidates for one shared question */
  recurring: { text: string; surveys: number }[];
  questions: number;
  hours: number;
  steps: PortfolioStep[];
  sentence: string;
}

const jaccard = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };

export function planPortfolio(entries: readonly PortfolioEntry[]): PortfolioPlan {
  const R = PORTFOLIO_RATES;
  /* the same bytes twice: keep the first */
  const firstByPrint = new Map<string, PortfolioEntry>();
  const dupOf = new Map<string, string[]>();
  const unique: PortfolioEntry[] = [];
  for (const e of entries) {
    const first = firstByPrint.get(e.fingerprint);
    if (first) dupOf.set(first.fileName, [...(dupOf.get(first.fileName) ?? []), e.fileName]);
    else { firstByPrint.set(e.fingerprint, e); unique.push(e); }
  }
  /* families: readable files joined when they share most of their question texts */
  const readable = unique.filter((e) => e.tier !== "unreadable" && e.texts.length >= 3);
  const keys = new Map(readable.map((e) => [e.fileName, new Set(e.texts.map((x) => x.k))]));
  const parent = new Map(readable.map((e) => [e.fileName, e.fileName]));
  const find = (x: string): string => { const p = parent.get(x)!; if (p === x) return x; const r = find(p); parent.set(x, r); return r; };
  const overlaps = new Map<string, number[]>();
  for (let i = 0; i < readable.length; i++) for (let j = i + 1; j < readable.length; j++) {
    const a = readable[i]!, b = readable[j]!;
    const o = jaccard(keys.get(a.fileName)!, keys.get(b.fileName)!);
    if (o >= R.familyAbove) { const ra = find(a.fileName), rb = find(b.fileName); if (ra !== rb) parent.set(rb, ra); overlaps.set(find(a.fileName), [...(overlaps.get(ra) ?? []), ...(overlaps.get(rb) ?? []), o]); }
  }
  const groups = new Map<string, PortfolioEntry[]>();
  for (const e of readable) groups.set(find(e.fileName), [...(groups.get(find(e.fileName)) ?? []), e]);
  const families: PortfolioFamily[] = [];
  const familyOf = new Map<string, string>();
  for (const [root, members] of groups) {
    if (members.length < 2) continue;
    const os = overlaps.get(root) ?? [];
    const id = `family_${families.length + 1}`;
    const name = members.map((m) => m.title).find(Boolean) ?? members[0]!.fileName.replace(/\.[^.]+$/, "");
    for (const m of members) familyOf.set(m.fileName, id);
    families.push({ id, name, files: members.map((m) => m.fileName), overlap: os.length ? Math.round((os.reduce((a, b) => a + b, 0) / os.length) * 100) : 0, note: `${members.length} files share most of their questions: versions or waves of one questionnaire. Import one, then check the others against it with tracker continuity before treating them as one trend.` });
  }
  /* a question asked in several UNRELATED surveys (a family counts once) */
  const where = new Map<string, { text: string; units: Set<string> }>();
  for (const e of readable) for (const x of e.texts) { const w = where.get(x.k) ?? { text: x.t, units: new Set<string>() }; w.units.add(familyOf.get(e.fileName) ?? e.fileName); where.set(x.k, w); }
  const recurring = [...where.values()].filter((w) => w.units.size >= R.recurringIn).map((w) => ({ text: w.text, surveys: w.units.size })).sort((a, b) => b.surveys - a.surveys || a.text.localeCompare(b.text)).slice(0, 40);

  const byTier: Record<PortfolioTier, number> = { ready: 0, review: 0, rebuild: 0, unreadable: 0 };
  for (const e of unique) byTier[e.tier]++;
  const rank: Record<PortfolioTier, number> = { ready: 0, review: 1, rebuild: 2, unreadable: 3 };
  const ordered = [...unique].sort((a, b) => rank[a.tier] - rank[b.tier] || a.minutes - b.minutes || a.fileName.localeCompare(b.fileName));
  const led = new Set<string>();
  const steps: PortfolioStep[] = ordered.map((e, i) => {
    const fam = familyOf.get(e.fileName) ?? null;
    const first = fam ? !led.has(fam) : true;
    if (fam) led.add(fam);
    const action = e.tier === "unreadable" ? `Set aside: ${e.why}`
      : e.tier === "rebuild" ? `Plan a rebuild: ${e.why}`
      : fam && !first ? `Import after the first of its family, then run tracker continuity against it. ${e.why}`
      : e.tier === "ready" ? `Import. ${e.why}` : `Import and review. ${e.why}`;
    return { order: i + 1, fileName: e.fileName, tier: e.tier, family: fam, action };
  });
  const questions = unique.reduce((n, e) => n + e.questions, 0);
  const hours = Math.round((unique.reduce((n, e) => n + e.minutes, 0) / 60) * 10) / 10;
  const dups = [...dupOf.values()].reduce((n, d) => n + d.length, 0);
  const sentence = !entries.length ? "No files."
    : `${s(unique.length, "survey")} with ${s(questions, "question")}${dups ? ` (${s(dups, "duplicate file")} set aside)` : ""}: ${byTier.ready} ready to import, ${byTier.review} to import and review, ${byTier.rebuild} to rebuild, ${byTier.unreadable} unreadable. About ${hours} hour${hours === 1 ? "" : "s"} of checking at the stated rates.${families.length ? ` ${s(families.length, "family", "families")} of versions or waves.` : ""}`;
  return { files: entries.length, byTier, duplicates: [...dupOf.entries()].map(([keep, same]) => ({ keep, same })), families, recurring, questions, hours, steps, sentence };
}
