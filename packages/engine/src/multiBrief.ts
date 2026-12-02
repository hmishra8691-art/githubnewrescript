import type { SurveyDefinition } from "@rescript/schema";
import type { SurveyAction } from "./surveyActions.js";
import { readResearchBrief, type BriefMethodology } from "./researchBrief.js";

/**
 * MULTI-INPUT BRIEFS (Level 5 roadmap A14, Phase 3 — 2026-12-02).
 *
 * A study rarely starts from one sentence. It starts from a brief document, last year's questionnaire, the concepts
 * or adverts to be tested, and a dataset from the previous wave. This reads them TOGETHER into one plan, and every
 * line of the plan says which source it came from and the words, question or variable it was read from.
 *
 *   document       read by the brief reader (researchBrief.ts): population, sample size, markets, quota dimensions,
 *                  languages, interview length, timeline, methods; and the objective, from a line that states it
 *   questionnaire  a past survey: which of its questions can be carried over for what the documents ask for (a quota
 *                  dimension, a method such as NPS), with their wording unchanged so a trend continues
 *   stimulus       a concept, advert, pack or image to be tested: becomes the concept list of the study
 *   dataset        a past wave's data, as variable summaries: the sample it achieved, and the composition of the
 *                  variables that match the quota dimensions — offered as quota targets, cited, for a person to confirm
 *
 * WHAT IT WILL NOT DO. Two sources that disagree (500 completes in the brief, 800 in the email) are a CONFLICT shown
 * with both citations; neither is chosen. A fact no source states is a GAP, asked of the researcher; nothing is filled
 * in. Quota targets from a past dataset describe that sample, not the population: they are offered, never applied.
 * Reading a file into text (Word, PDF, a QSF) is the import engine's job and happens before this.
 */
export type BriefSource =
  | { id: string; name: string; kind: "document"; text: string }
  | { id: string; name: string; kind: "questionnaire"; def: SurveyDefinition }
  | { id: string; name: string; kind: "stimulus"; label: string; mediaType?: "image" | "video" | "audio" | "text"; url?: string; description?: string }
  | { id: string; name: string; kind: "dataset"; n: number; variables: { name: string; label?: string; categories?: { code: string; label: string; count: number }[] }[] };

export interface Citation { sourceId: string; source: string; kind: BriefSource["kind"]; /** the words, the question or the variable it was read from */ where: string }
export type FactKey = "objective" | "population" | "sampleSize" | "markets" | "quotaDimensions" | "languages" | "loiMinutes" | "timelineDays" | "methods";
export interface BriefFact { key: FactKey; label: string; value: string | number | string[]; cites: Citation[] }
export interface BriefConflict { key: FactKey; label: string; values: { value: string | number | string[]; cites: Citation[] }[]; ask: string }
export interface ReuseSuggestion { for: string; questionCode: string; questionText: string; type: string; why: string; cites: Citation[] }
export interface QuotaOffer { dimension: string; variable: string; n: number; shares: { code: string; label: string; share: number }[]; caution: string; cites: Citation[] }
export interface MultiBrief {
  sources: { id: string; name: string; kind: BriefSource["kind"]; read: string }[];
  facts: BriefFact[];
  conflicts: BriefConflict[];
  gaps: { key: FactKey; ask: string }[];
  /** the concepts to test, from the stimuli */
  concepts: { label: string; cites: Citation[] }[];
  reuse: ReuseSuggestion[];
  quotaOffers: QuotaOffer[];
  /** the project type the sources point to (A12's method agents), when they name one method */
  projectType: { type: string; cites: Citation[] } | null;
  /** recording what was read as the research design: only the facts with no conflict */
  actions: SurveyAction[];
  ready: boolean;
}

const LABELS: Record<FactKey, string> = { objective: "Objective", population: "Population", sampleSize: "Sample size", markets: "Markets", quotaDimensions: "Quota dimensions", languages: "Languages", loiMinutes: "Interview length (minutes)", timelineDays: "Timeline (days)", methods: "Methods" };
const OBJECTIVE_RE = /(?:^|[\n.!?]\s*)(?:(?:the |our |my )?(?:research |study |business |primary |main |key )?(?:objective|aim|goal|purpose)s?\s*(?:is|are|:|-)\s*(?:to\s+)?|(?:we|i|the client|the team)\s+(?:want|wants|need|needs|would like|aim|aims)\s+to\s+(?=understand|find|learn|know|measure|identify|test|explore|determine|assess|quantify|evaluate)|the study (?:will|should|must)\s+)([^\n.!?]{12,260})/i;
const DIM_RE: Record<string, RegExp> = { age: /\bage\b/i, gender: /\bgender\b|\bsex\b/i, region: /\bregion|\bstate\b|\bzone\b|\bprovince\b/i, income: /\bincome\b|\bsec\b|\bnccs\b/i, country: /\bcountr/i, specialty: /\bspecialt/i, department: /\bdepartment\b/i, tenure: /\btenure\b/i, "city tier": /\btier\b/i, "urban/rural": /\burban\b|\brural\b/i };
const METHOD_Q: Partial<Record<BriefMethodology, { test: (q: { type: string; text: string }) => boolean; why: string }>> = {
  nps: { test: (q) => q.type === "nps" || /\bhow likely\b.{0,60}\brecommend\b/i.test(q.text), why: "the likelihood-to-recommend question; keep its wording and scale for the score to compare" },
  maxdiff: { test: (q) => /maxdiff/.test(q.type), why: "the MaxDiff exercise; its item list can be carried or revised" },
  conjoint: { test: (q) => /conjoint|cbc/.test(q.type), why: "the conjoint exercise; its attributes and levels can be carried or revised" },
  brand_funnel: { test: (q) => /\b(?:aware|heard of|consider|ever (?:used|bought))\b/i.test(q.text) && /multi|single/.test(q.type), why: "a brand funnel stage; keep the brand list and order rules for the trend" },
};
const PROJECT_OF: Partial<Record<BriefMethodology, string>> = { conjoint: "conjoint", maxdiff: "maxdiff", concept_test: "concept_test", /* "tracking" is how a study repeats, not what it is: an NPS tracker is not a brand tracker */ brand_funnel: "brand_tracker", van_westendorp: "pricing", segmentation: "segmentation", nps: "nps_drivers", driver_analysis: "nps_drivers" };
const plain = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const same = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].map((x) => String(x).toLowerCase()).sort() : typeof a === "string" ? a.toLowerCase().trim() : a) === JSON.stringify(Array.isArray(b) ? [...b].map((x) => String(x).toLowerCase()).sort() : typeof b === "string" ? b.toLowerCase().trim() : b);

export function assembleBrief(sources: BriefSource[]): MultiBrief {
  const cite = (s: BriefSource, where: string): Citation => ({ sourceId: s.id, source: s.name, kind: s.kind, where: where.slice(0, 200) });
  /* every reading of every fact, before merging */
  const readings = new Map<FactKey, { value: string | number | string[]; cite: Citation }[]>();
  const put = (key: FactKey, value: string | number | string[] | null | undefined, c: Citation) => {
    if (value == null || (Array.isArray(value) && !value.length) || value === "") return;
    (readings.get(key) ?? readings.set(key, []).get(key)!).push({ value, cite: c });
  };
  const read: MultiBrief["sources"] = [];
  const methodCites = new Map<BriefMethodology, Citation[]>();

  for (const s of sources) {
    if (s.kind === "document") {
      const b = readResearchBrief(s.text);
      const words = (what: string, value?: string) => b.signals.find((x) => x.what === what && (value === undefined || x.value === value))?.words ?? "";
      const om = OBJECTIVE_RE.exec(s.text);
      if (om) put("objective", plain(om[1]).replace(/^to\s+/i, "").replace(/^./, (c) => c.toUpperCase()), cite(s, `“${plain(om[0]).replace(/^[.!?]\s*/, "")}”`));
      put("population", b.population, cite(s, `“${words("population")}”`));
      put("sampleSize", b.sampleSize, cite(s, `“${words("sample size")}”${b.sampleBasis ? ` (${b.sampleBasis})` : ""}`));
      put("markets", b.countries, cite(s, b.countries.map((c) => `“${c}”`).join(", ")));
      put("quotaDimensions", b.quotas, cite(s, b.quotas.map((q) => `“${words("quota", q)}”`).join(", ")));
      put("languages", b.languages, cite(s, b.languages.map((l) => `“${l}”`).join(", ")));
      put("loiMinutes", b.loiMinutes, cite(s, `“${words("length")}”`));
      put("timelineDays", b.timelineDays, cite(s, `“${words("timeline")}”`));
      put("methods", b.methods, cite(s, b.methods.map((m) => `“${words("methodology", m)}”`).join(", ")));
      for (const m of b.methods) (methodCites.get(m) ?? methodCites.set(m, []).get(m)!).push(cite(s, `“${words("methodology", m)}”`));
      read.push({ id: s.id, name: s.name, kind: s.kind, read: `${s.text.length.toLocaleString("en-US")} characters; ${b.signals.length} reading(s)${om ? ", the objective among them" : ""}.` });
    } else if (s.kind === "questionnaire") {
      const obj = s.def.research?.objective?.trim();
      if (obj) put("objective", obj, cite(s, "its recorded research objective"));
      const langs = (s.def as { localization?: { languages?: { code: string }[] } }).localization?.languages?.map((l) => l.code) ?? [];
      read.push({ id: s.id, name: s.name, kind: s.kind, read: `${s.def.questions.length} question(s)${langs.length ? `, ${langs.length} language version(s)` : ""}${obj ? ", an objective recorded" : ""}.` });
    } else if (s.kind === "stimulus") {
      read.push({ id: s.id, name: s.name, kind: s.kind, read: `${s.mediaType ?? "stimulus"}: “${s.label}”.` });
    } else {
      read.push({ id: s.id, name: s.name, kind: s.kind, read: `${s.n.toLocaleString("en-US")} case(s), ${s.variables.length} variable(s).` });
    }
  }

  /* ---- merge: agreeing readings are one fact with every citation; disagreeing ones are a conflict ---- */
  const facts: BriefFact[] = [];
  const conflicts: BriefConflict[] = [];
  for (const [key, rs] of readings) {
    /* lists from several documents add up (markets, quota dimensions, languages, methods): naming more is not disagreeing */
    if (key === "markets" || key === "quotaDimensions" || key === "languages" || key === "methods") {
      const all = [...new Set(rs.flatMap((r) => r.value as string[]))];
      facts.push({ key, label: LABELS[key], value: all, cites: rs.map((r) => r.cite) });
      continue;
    }
    const groups: { value: string | number | string[]; cites: Citation[] }[] = [];
    for (const r of rs) { const g = groups.find((x) => same(x.value, r.value)); if (g) g.cites.push(r.cite); else groups.push({ value: r.value, cites: [r.cite] }); }
    if (groups.length === 1) facts.push({ key, label: LABELS[key], value: groups[0].value, cites: groups[0].cites });
    else conflicts.push({ key, label: LABELS[key], values: groups, ask: `${LABELS[key]}: ${groups.map((g) => `${Array.isArray(g.value) ? g.value.join(", ") : g.value} (${g.cites.map((c) => c.source).join(", ")})`).join(" or ")}? The sources disagree; say which holds.` });
  }
  const has = (k: FactKey) => facts.some((f) => f.key === k) || conflicts.some((c) => c.key === k);
  const gaps: MultiBrief["gaps"] = [];
  if (!has("objective")) gaps.push({ key: "objective", ask: "What should this study find out? No source states an objective." });
  if (!has("population")) gaps.push({ key: "population", ask: "Who is the study among? No source names the population." });
  if (!has("sampleSize")) gaps.push({ key: "sampleSize", ask: "How many completes? No source gives a sample size." });

  /* ---- stimuli → the concepts ---- */
  const concepts = sources.filter((s): s is Extract<BriefSource, { kind: "stimulus" }> => s.kind === "stimulus").map((s) => ({ label: s.label, cites: [cite(s, `${s.mediaType ?? "stimulus"}${s.url ? ` at ${s.url}` : ""}`)] }));

  /* ---- a past questionnaire → what can be carried over, for what the documents ask ---- */
  const dims = (facts.find((f) => f.key === "quotaDimensions")?.value as string[] | undefined) ?? [];
  const methods = (facts.find((f) => f.key === "methods")?.value as BriefMethodology[] | undefined) ?? [];
  const reuse: ReuseSuggestion[] = [];
  for (const s of sources) {
    if (s.kind !== "questionnaire") continue;
    for (const d of dims) {
      const re = DIM_RE[d];
      const q = re && s.def.questions.find((x) => /single|dropdown|numeric/.test(x.type) && re.test(`${x.code} ${x.variableName} ${plain(x.text)}`));
      if (q) reuse.push({ for: `the ${d} quota`, questionCode: q.code, questionText: plain(q.text).slice(0, 160), type: q.type, why: "the same question and answer codes keep the quota cells comparable with the earlier study", cites: [cite(s, `${q.code}: “${plain(q.text).slice(0, 80)}”`)] });
    }
    for (const m of methods) {
      const rule = METHOD_Q[m];
      if (!rule) continue;
      for (const q of s.def.questions.filter((x) => rule.test({ type: x.type, text: plain(x.text) })).slice(0, 4)) reuse.push({ for: m.replace(/_/g, " "), questionCode: q.code, questionText: plain(q.text).slice(0, 160), type: q.type, why: rule.why, cites: [cite(s, `${q.code}: “${plain(q.text).slice(0, 80)}”`)] });
    }
  }

  /* ---- a past dataset → the composition of what matches a quota dimension, offered as targets ---- */
  const quotaOffers: QuotaOffer[] = [];
  for (const s of sources) {
    if (s.kind !== "dataset") continue;
    for (const d of dims) {
      const re = DIM_RE[d];
      const v = re && s.variables.find((x) => x.categories?.length && re.test(`${x.name} ${x.label ?? ""}`));
      if (!v) continue;
      const total = v.categories!.reduce((t, c) => t + c.count, 0);
      if (total <= 0) continue;
      quotaOffers.push({ dimension: d, variable: v.name, n: total, shares: v.categories!.map((c) => ({ code: c.code, label: c.label, share: Math.round((c.count / total) * 1000) / 10 })), caution: "These are the shares the earlier sample ACHIEVED, not the population's. Use them to match the earlier wave; for a representative sample, give census or panel-book figures.", cites: [cite(s, `${v.name}${v.label ? ` (${v.label})` : ""}, ${total.toLocaleString("en-US")} answering`)] });
    }
  }

  /* ---- the project type, when the sources name one method (or bring concepts to test) ---- */
  const types = new Map<string, Citation[]>();
  for (const [m, cs] of methodCites) { const t = PROJECT_OF[m]; if (t) types.set(t, [...(types.get(t) ?? []), ...cs]); }
  if (concepts.length >= 2 && !types.size) types.set("concept_test", concepts.flatMap((c) => c.cites));
  const projectType = types.size === 1 ? { type: [...types.keys()][0], cites: [...types.values()][0] } : null;

  /* ---- what can be recorded: the facts nobody disputes ---- */
  const fact = <T,>(k: FactKey) => facts.find((f) => f.key === k)?.value as T | undefined;
  const research: Record<string, unknown> = { op: "set_research" };
  if (fact<string>("objective")) research.objective = fact<string>("objective");
  if (fact<string>("population")) research.population = fact<string>("population");
  if (fact<number>("sampleSize")) research.sampleSize = fact<number>("sampleSize");
  const used = [...new Set(facts.flatMap((f) => f.cites.map((c) => c.source)))];
  if (used.length) research.sources = used;
  const actions = Object.keys(research).length > 1 ? [research as unknown as SurveyAction] : [];
  return { sources: read, facts, conflicts, gaps, concepts, reuse, quotaOffers, projectType, actions, ready: conflicts.length === 0 && gaps.length === 0 };
}

/** the citations of a plan line as words: “the brief (“1,000 completes”); last year's questionnaire (S2: “Your age”)” */
export function citeText(cites: Citation[]): string {
  return cites.map((c) => `${c.source}${c.where ? ` (${c.where})` : ""}`).join("; ");
}
