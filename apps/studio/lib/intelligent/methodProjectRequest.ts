import type { SurveyDefinition } from "@rescript/schema";
import { parseAttributes, parsePrices, type MethodInputs } from "@rescript/engine";
import { methodProject, projectTypeFor, PROJECT_TYPES, type MethodProject, type ProjectType } from "@rescript/templates";

/**
 * A METHOD PROJECT ASKED FOR IN WORDS (Level 5 roadmap A12, 2026-12-02).
 *
 *   "Plan a concept test project. Concepts: Oat latte; Cold brew; Chai. Objective: pick the concept to launch."
 *   "Build the conjoint project. Attributes: Price: $9, $14, $19 | Storage: 50 GB, 200 GB. Objective: …"
 *
 * "Plan" (or "outline", "end to end") answers with the whole plan: the method, the sample and why, each stage's
 * steps with whether they would run or ask, and what the checks saw on the survey the plan would produce. "Build"
 * (or "create", "set up") opens that plan's draft actions for approval, with any failed check as a warning. A
 * required input that was not given is asked for; nothing is built from example values.
 *
 * The inputs are read from "key: value" parts of the sentence — product, currency, prices, concepts, brands, items,
 * statements, attributes, sample, minutes, objective — nothing is guessed from the rest of the wording.
 */
const KEYS = ["objective", "product", "currency", "prices", "concepts", "brands", "items", "statements", "attributes", "sample", "minutes"] as const;
type Key = (typeof KEYS)[number];
const KEY_RE = new RegExp(`(?:^|[\\s.;,])(${KEYS.join("|")})\\s*:`, "gi");

export interface MethodProjectRequest { type: ProjectType; mode: "plan" | "build"; inputs: MethodInputs; objective?: string }

function parts(text: string): Partial<Record<Key, string>> {
  const out: Partial<Record<Key, string>> = {};
  const marks: { key: Key; start: number; from: number }[] = [];
  for (const m of text.matchAll(KEY_RE)) marks.push({ key: m[1].toLowerCase() as Key, start: m.index! + (m[0].length - m[0].trimStart().length), from: m.index! + m[0].length });
  /* an attribute list holds its own "Name: levels" pairs: once "attributes:" starts, only a later known key ends it */
  marks.forEach((mk, i) => { const end = marks[i + 1]?.start ?? text.length; out[mk.key] = text.slice(mk.from, end).replace(/^[\s.;,]+|[\s.;,]+$/g, "").trim(); });
  return out;
}
const listOf = (v: string): string[] => (/[;\n|]/.test(v) ? v.split(/[;\n|]/) : v.split(",")).map((x) => x.trim().replace(/\.$/, "")).filter(Boolean);

export function methodProjectRequest(text: string): MethodProjectRequest | null {
  const t = text.replace(/\s+/g, " ").trim();
  const head = t.split(KEY_RE)[0] ?? t;
  if (!/\bproject\b|\bend[- ]to[- ]end\b/i.test(head)) return null;
  if (/\b(?:delete|remove|clear)\b/i.test(head)) return null;
  const type = projectTypeFor(head);
  if (!type) return null;
  const build = /\b(?:build|create|set up|setup|make|start)\b/i.test(head) && !/\b(?:plan|outline|what would|how would)\b/i.test(head);
  const p = parts(text);
  const inputs: MethodInputs = {};
  if (p.product) inputs.product = p.product;
  if (p.currency) inputs.currency = p.currency.slice(0, 4);
  if (p.prices) { const ps = parsePrices(p.prices); if (ps.length) inputs.prices = ps; }
  for (const k of ["concepts", "brands", "items", "statements"] as const) if (p[k]) { const xs = listOf(p[k]!); if (xs.length) inputs[k] = xs; }
  if (p.attributes) { const at = parseAttributes(p.attributes.replace(/\s*[|\n]\s*/g, "\n")); if (at.length) inputs.attributes = at; }
  if (p.sample) { const n = Number(p.sample.replace(/[^\d]/g, "")); if (n > 0) inputs.sample = n; }
  if (p.minutes) { const n = Number(p.minutes.replace(/[^\d.]/g, "")); if (n > 0) inputs.minutes = n; }
  return { type, mode: build ? "build" : "plan", inputs, ...(p.objective ? { objective: p.objective.slice(0, 500) } : {}) };
}

export function runMethodProject(def: SurveyDefinition, req: MethodProjectRequest): MethodProject {
  return methodProject(def, req.type, { inputs: req.inputs, ...(req.objective ? { objective: req.objective } : {}) });
}

type Sections = { title: string; items: { label: string; detail?: string }[] }[];
const STAGE: Record<string, string> = { design: "Design", programming: "Programming", testing: "Testing", soft_launch: "Soft launch", fieldwork: "Fieldwork", cleaning: "Cleaning", analysis: "Analysis", reporting: "Reporting" };

/** the plan, or what is needed before there can be one */
export function methodProjectAnswer(p: MethodProject, sentence: string): { answer: string; sections: Sections } {
  if (!p.ready && p.needs.length) {
    return {
      answer: `${p.name} project (${p.methodology.name}): nothing is built yet, because the method needs ${p.needs.length === 1 ? "one thing" : `${p.needs.length} things`} only you can say. Add ${p.needs.length === 1 ? "it" : "them"} to the sentence as “key: value” and ask again. Nothing is filled in with examples.`,
      sections: [
        { title: "Needed", items: p.needs.map((n) => ({ label: `${n.key}: ${n.ask}`, ...(n.example ? { detail: `For example — ${n.key}: ${n.example.replace(/\n/g, " | ")}` } : {}) })) },
        { title: "The method", items: [{ label: p.methodology.name, detail: `Fits: ${p.methodology.fit}. Trade-offs: ${p.methodology.tradeoffs.join("; ")}.` }, { label: "Sample", detail: p.sample.why }] },
      ],
    };
  }
  const failed = p.checks.filter((c) => !c.passed);
  const stages = [...new Set(p.steps.map((s) => s.stage))];
  return {
    answer: `${p.name} project, planned end to end with ${p.methodology.name}: ${p.sample.completes} completes${p.minutes ? `, about ${p.minutes.typical} minutes` : ""}, ${p.result ? p.result.questions.length : 0} questions in the survey it would produce. ${failed.length ? `${failed.length} of ${p.checks.length} checks did not pass on that survey; they are listed under Testing.` : `All ${p.checks.length} checks pass on that survey.`} Nothing has been changed. To open the build for approval, say: “${sentence.replace(/\b(?:plan|outline)\b/i, "Build").replace(/\bend[- ]to[- ]end\b/i, "").replace(/\s+/g, " ").trim().slice(0, 300)}”.`,
    sections: [
      { title: "The method and the sample", items: [{ label: p.methodology.name, detail: `Fits: ${p.methodology.fit}. Trade-offs: ${p.methodology.tradeoffs.join("; ")}.` }, { label: `${p.sample.completes} completes`, detail: p.sample.why }, ...(p.minutes ? [{ label: `About ${p.minutes.typical} minutes`, detail: `${p.minutes.longest} for a respondent who sees everything. Planning rates, not timings.` }] : [])] },
      ...stages.map((st) => ({ title: STAGE[st] ?? st, items: p.steps.filter((s) => s.stage === st).map((s) => ({ label: `${s.title}${s.kind === "check" ? "" : ` — ${s.status === "needs_input" ? "needs you" : s.decision.action === "ask" ? "waits for your approval" : "runs"}`}`, detail: `${s.why}${s.kind === "check" || s.status === "needs_input" ? "" : ` ${s.decision.because}`}` })) })),
      { title: "The report", items: p.report.map((r) => ({ label: r })) },
      ...(p.notes.length ? [{ title: "Notes", items: p.notes.map((n) => ({ label: n })) }] : []),
    ],
  };
}

export { PROJECT_TYPES };
