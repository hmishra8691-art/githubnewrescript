import type { SurveyDefinition } from "@rescript/schema";
import type { SimulationConfig, SimulationRunReport } from "@rescript/templates";
import { coverSurvey, observe, pretestSurvey, specialistReview, type CoverageReport, type Pretest, type SpecialistReview } from "@rescript/templates";

/**
 * "GENERATE 100 TEST RESPONSES AND TEST EVERYTHING" (2026-11-09) — Intelligent Mode's reading of a simulation request,
 * and the answer it gives. Deterministic: the sentence becomes a SimulationConfig (the same one the Manual form
 * builds), the run happens in the browser through the real engine (runSimulation), and the answer states what was
 * found. Saving the respondents as TEST data and opening the full report are offered as the next sentences.
 */
const WORDS: Record<string, number> = { ten: 10, twenty: 20, fifty: 50, hundred: 100, "one hundred": 100, "two hundred": 200, "five hundred": 500, thousand: 1000 };

export function simulationRequest(text: string, def: SurveyDefinition): { config: SimulationConfig; understood: string } | null {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  const asks = /\b(?:generate|create|simulate|run|make|produce|add)\b.{0,40}\b(?:test |dummy |fake |synthetic |simulated )?(?:responses?|respondents?|completes?|interviews?|data)\b/.test(t)
    || /\b(?:simulate|simulation)\b.{0,30}\b(?:survey|questionnaire|respondents?|responses?)\b/.test(t)
    || /\btest the (?:survey|questionnaire)\b.{0,30}\b(?:with|using) \d+/.test(t);
  if (!asks || /\b(?:delete|remove|clear)\b/.test(t)) return null;
  if (!/\b(?:test|dummy|fake|synthetic|simulat|qa)\w*\b/.test(t)) return null;
  const n = t.match(/\b(\d{1,4})\b/);
  const word = Object.keys(WORDS).find((w) => new RegExp(`\\b${w}\\b`).test(t));
  const count = Math.max(1, Math.min(2000, n ? Number(n[1]) : word ? WORDS[word] : 100));
  const edge = /\bedge|boundary|extreme|corner\b/.test(t);
  const ends = /\bterminat|screen.?outs?|quota|disqualif/.test(t);
  /* a named block or section: focus the run there */
  const focus: string[] = [];
  const walk = (nodes: SurveyDefinition["flow"]) => {
    for (const nd of nodes) {
      const title = String((nd as { title?: string }).title ?? "").toLowerCase();
      if (nd.type === "block" && title.length > 2 && t.includes(title)) focus.push(nd.id);
      const k = nd as { children?: SurveyDefinition["flow"]; branches?: { children: SurveyDefinition["flow"] }[]; otherwise?: SurveyDefinition["flow"] };
      for (const c of [k.children, ...(k.branches ?? []).map((b) => b.children), k.otherwise]) if (c) walk(c);
    }
  };
  walk(def.flow);
  const config: SimulationConfig = { count, seed: 20261109, edgeRate: edge ? 0.5 : 0.2, completeShare: ends ? 0.6 : 0.75, probeInvalid: true, ...(focus.length ? { focus } : {}) };
  return { config, understood: `Simulate ${count} test respondents through the real survey logic${edge ? ", half of them on edge cases" : ""}${ends ? ", with more screen-outs and quota paths" : ""}${focus.length ? `, focused on ${focus.join(", ")}` : ""}, and check what happened.` };
}

/**
 * PATH COVERAGE ASKED FOR IN WORDS (Level 5 roadmap P2): "test every path", "which test respondents cover all the
 * logic?", "check path coverage". Answered by coverSurvey: the goals, what was met, the smallest test script, and
 * quota feasibility. Nothing is saved.
 */
export function coverageRequest(text: string): boolean {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (/\b(?:delete|remove|clear)\b/.test(t)) return false;
  return /\b(?:path|logic|branch|route) coverage\b/.test(t)
    || /\b(?:test|check|cover|walk|exercise)\b.{0,20}\b(?:every|each|all(?: the)?)\b.{0,12}\b(?:paths?|routes?|branch(?:es)?|logic)\b/.test(t)
    || /\b(?:smallest|minimum|fewest)\b.{0,40}\b(?:respondents?|script|cases?)\b.{0,30}\b(?:cover|test)/.test(t)
    || /\bquota feasibility\b|\bcan (?:the|my) quotas? (?:be )?fill\b/.test(t);
}

export function coverageAnswer(def: SurveyDefinition, r: CoverageReport): { answer: string; sections: { title: string; items: { label: string; detail?: string }[] }[] } {
  const code = (id: string) => def.questions.find((q) => q.id === id)?.code ?? id;
  const answer = `${r.met.length} of ${r.goals.length} logic goals met (${r.share}%) by ${r.simulated} simulated respondents. The smallest test script that covers them all is ${r.script.length} respondent${r.script.length === 1 ? "" : "s"}.${r.unmet.length ? ` ${r.unmet.length} goal${r.unmet.length === 1 ? " was" : "s were"} not met — listed with the reason.` : " Every goal was met."}${r.quotaProblems.length || r.quotas.some((q) => q.problem) ? " Quota problems found." : ""}`;
  return {
    answer,
    sections: [
      ...(r.unmet.length ? [{ title: "Not met", items: r.unmet.slice(0, 12).map((u) => ({ label: u.goal.label, detail: u.why })) }] : []),
      { title: "Test script (walk these by hand)", items: r.script.map((s, i) => ({ label: `Respondent ${i + 1} (${s.code}, simulated, ends ${s.endStatus}) covers ${s.covers.length} goal${s.covers.length === 1 ? "" : "s"}`, detail: Object.entries(s.answers).slice(0, 12).map(([k, v]) => `${code(k)} = ${Array.isArray(v) ? v.join("+") : typeof v === "object" && v ? JSON.stringify(v) : String(v)}`).join(", ") })) },
      ...(r.quotas.length ? [{ title: "Quota feasibility", items: [...r.quotaProblems.map((p) => ({ label: p })), ...r.quotas.map((q) => ({ label: `${q.quota} · ${q.label}: entered by ${q.entered} simulated completes${q.target != null ? `, target ${q.target}` : ""}, maximum ${q.limit}`, ...(q.problem ? { detail: q.problem } : {}) }))] }] : []),
    ],
  };
}
export { coverSurvey };

/**
 * THE COGNITIVE PRE-TEST ASKED FOR IN WORDS (Level 5 roadmap A13): "pre-test the questionnaire", "is anything
 * ambiguous?", "how long will it take each route?", "check the respondent burden". Answered by pretestSurvey over
 * simulated respondents' paths. Nothing is saved, and the answer says the respondents are simulated.
 */
export function pretestRequest(text: string): boolean {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (/\b(?:delete|remove|clear)\b/.test(t)) return false;
  return /\b(?:cognitive )?pre-?test\b/.test(t) && /\b(?:survey|questionnaire|it|this|wording|questions?)\b/.test(t)
    || /\b(?:respondent|survey|questionnaire)(?:'s)? burden\b|\bburden (?:of|on) (?:the )?(?:respondents?|survey|questionnaire)\b/.test(t)
    || /\b(?:anything|which questions?|what)\b.{0,30}\b(?:ambiguous|unclear|confusing|vague)\b/.test(t)
    || /\bread (?:it|the (?:survey|questionnaire)) (?:as|like) a respondent\b/.test(t);
}

export { pretestSurvey, specialistReview };

/**
 * SPECIALIST REVIEWERS ASKED FOR IN WORDS (Level 5 roadmap A9): "review it as the four specialists", "score my
 * survey", "what would a methodologist say?". The review runs here (the engine's checks read by four rubrics) and is
 * kept on the server when 0118 is applied.
 */
export function specialistRequest(text: string): boolean {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (/\b(?:delete|remove|clear)\b/.test(t)) return false;
  return /\b(?:specialist|expert)s?\b.{0,20}\breview|\breview\b.{0,30}\b(?:as|by|from|with) (?:the )?(?:four |4 )?(?:specialists?|experts?|reviewers?)\b/.test(t)
    || /\b(?:four|4) reviewers?\b/.test(t)
    || /\bscore (?:my|the|this) (?:survey|questionnaire)\b/.test(t)
    || /\bwhat would (?:a|the) (?:methodologist|analyst|programmer|respondent advocate) say\b/.test(t);
}

export function specialistAnswer(r: SpecialistReview, stored: string | null): { answer: string; sections: { title: string; items: { label: string; detail?: string }[] }[] } {
  const answer = `Four reviewers read the survey: ${r.reviewers.map((x) => `${x.name} ${x.score}`).join(", ")} (overall ${r.overall} of 100). ${r.disagreements.length ? `${r.disagreements.length} disagreement${r.disagreements.length === 1 ? "" : "s"} between them, shown below and left to you.` : "They do not disagree on any question."} ${r.rubric}${stored ? ` ${stored}` : ""}`;
  return {
    answer,
    sections: [
      ...r.reviewers.map((x) => ({ title: `${x.name}: ${x.score}`, items: x.criteria.map((c) => ({ label: `${!c.checked ? "Not checked" : c.passed ? "Passed" : "Not passed"}: ${c.label}`, ...(c.findings.length ? { detail: c.findings.slice(0, 3).map((f) => `${f.severity}: ${f.message}`).join(" ") + (c.findings.length > 3 ? ` (+${c.findings.length - 3} more)` : "") } : {}) })) })),
      ...(r.disagreements.length ? [{ title: "Where they disagree", items: r.disagreements.slice(0, 12).map((d) => ({ label: `${d.code}: the respondent advocate would cut it down; the ${d.needs.reviewer} needs it`, detail: `${d.advocate} Needed by: ${d.needs.because.join("; ")}.` })) }] : []),
      ...(r.agreedCuts.length ? [{ title: `Agreed by all four: candidates to cut (${r.agreedCuts.length})`, items: r.agreedCuts.slice(0, 12).map((c) => ({ label: c.code, detail: c.why })) }] : []),
    ],
  };
}

export function pretestAnswer(def: SurveyDefinition, r: Pretest): { answer: string; sections: { title: string; items: { label: string; detail?: string }[] }[] } {
  const p = r.paths;
  const warn = r.findings.filter((f) => f.severity === "warning").length;
  const answer = `Pre-test by ${p.respondents} simulated respondents (${p.completes} completing): a typical completing route takes about ${p.medianMinutes} minutes, one in ten more than ${p.p90Minutes}, the longest ${p.longestMinutes}. ${r.findings.length ? `${r.findings.length} finding${r.findings.length === 1 ? "" : "s"}, ${warn} of them warning${warn === 1 ? "" : "s"}, each with how many of the simulated respondents met it.` : "Nothing ambiguous, heavy or leading was found by the rules."} ${r.label}`;
  const group = (k: string) => r.findings.filter((f) => f.kind === k);
  const item = (f: Pretest["findings"][number]) => ({ label: f.message, detail: `${f.severity} · ${f.rule.replace(/_/g, " ")} · met by ${f.respondents} of ${p.respondents} simulated respondents` });
  void def;
  return {
    answer,
    sections: [
      ...(group("ambiguity").length ? [{ title: "Ambiguity", items: group("ambiguity").slice(0, 15).map(item) }] : []),
      ...(group("burden").length ? [{ title: "Burden", items: group("burden").slice(0, 10).map(item) }] : []),
      ...(group("wording").length ? [{ title: "Wording", items: group("wording").slice(0, 10).map(item) }] : []),
      ...(p.longest ? [{ title: "The longest simulated route", items: [{ label: `${p.longest.code}: ${p.longest.minutes} minutes, ${p.longest.questions} questions, ${p.longest.grids} grids (at most ${p.longest.gridRun} in a row), ${p.longest.openEnds} open answers` }] }] : []),
    ],
  };
}

/** the answer Intelligent Mode gives after a run */
export function simulationAnswer(def: SurveyDefinition, r: SimulationRunReport): { answer: string; sections: { title: string; items: { label: string; detail?: string }[] }[] } {
  const q = r.coverage.questions;
  const ends = Object.entries(r.endings).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ");
  const bad = r.probes.filter((p) => !p.rejected);
  /* what the run SAW, as observations (which question, which condition, which simulated respondents) — not sentences to parse */
  const seen = observe(def, r).observations;
  const found = seen.filter((o) => o.severity !== "note").length;
  const answer = `${r.produced} simulated test respondents went through the survey (run ${r.runId}, nothing saved yet): ${ends}. ${q.exercised} of ${q.total} questions were reached. ${found === 0 ? "No problems found." : `${found} problem${found === 1 ? "" : "s"} found — listed below, each with the condition and the simulated respondents it happened to.`}`;
  const label = (id?: string) => (id ? def.questions.find((x) => x.id === id)?.code ?? id : "");
  return {
    answer,
    sections: [
      ...(seen.length ? [{ title: "What was seen", items: seen.slice(0, 12).map((o) => ({
        label: o.message,
        detail: [
          o.condition ? `${o.condition.where}: ${o.condition.text}` : "",
          ...o.respondents.map((x) => `${x.code} (simulated, ended ${x.endStatus}${x.lastPage ? ` on ${x.lastPage}` : ""})${Object.keys(x.answers).length ? `: ${Object.entries(x.answers).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join("+") : String(v)}`).join(", ")}` : ""}`),
          o.look,
        ].filter(Boolean).join(" · "),
      })) }] : []),
      { title: "Validation probes", items: [{ label: `${r.probes.length - bad.length} of ${r.probes.length} invalid answers were refused by the survey's own rules${bad.length ? ` — accepted: ${bad.slice(0, 4).map((b) => `${label(b.question)} (${b.probe})`).join("; ")}` : ""}` }] },
      ...(r.randomization.length ? [{ title: "Randomization", items: r.randomization.slice(0, 6).map((x) => ({ label: `${x.variable}: ${x.balanced ? "balanced" : "unbalanced"}`, detail: x.items.slice(0, 4).map((i) => `${i.item} first ${Math.round(i.firstShare * 100)}%`).join(", ") })) }] : []),
    ],
  };
}

/* the run Intelligent Mode just made, handed to the Tests panel's full report (read once) */
let pending: { config: SimulationConfig; report: SimulationRunReport } | null = null;
export function setPendingSimulation(p: { config: SimulationConfig; report: SimulationRunReport } | null): void { pending = p; }
export function takePendingSimulation(): { config: SimulationConfig; report: SimulationRunReport } | null { const p = pending; pending = null; return p; }

/* ------------------------------------------------------------ the Manual form's text fields → a configuration */

const qOf = (def: SurveyDefinition, ref: string) => { const r = ref.trim().toLowerCase(); return def.questions.find((q) => q.code?.toLowerCase() === r || q.variableName?.toLowerCase() === r || q.id.toLowerCase() === r) ?? null; };
const valueOf = (raw: string): unknown => { const v = raw.trim().replace(/^["']|["']$/g, ""); return /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : v; };

/** "Seniors, 30%, Q3=70; Q1=1" per line → profiles; errors name the line */
export function parseProfiles(def: SurveyDefinition, text: string): { profiles: NonNullable<SimulationConfig["profiles"]>; errors: string[] } {
  const profiles: NonNullable<SimulationConfig["profiles"]> = [], errors: string[] = [];
  for (const [i, line] of text.split("\n").map((l) => l.trim()).entries()) {
    if (!line) continue;
    const m = line.match(/^([^,]+),\s*(\d+(?:\.\d+)?)\s*%?\s*(?:,\s*(.*))?$/);
    if (!m) { errors.push(`Profile line ${i + 1}: write “Name, 30%, Q3=70; Q1=1”.`); continue; }
    const answers: Record<string, unknown> = {};
    for (const pair of (m[3] ?? "").split(/[;]/).map((x) => x.trim()).filter(Boolean)) {
      const [ref, val] = pair.split("=");
      const q = ref ? qOf(def, ref) : null;
      if (!q || val === undefined) { errors.push(`Profile “${m[1].trim()}”: “${pair}” names no question.`); continue; }
      answers[q.id] = q.type === "multi_select" ? val.split("|").map(valueOf) : valueOf(val);
    }
    profiles.push({ name: m[1].trim(), share: Number(m[2]) / 100, answers });
  }
  return { profiles, errors };
}
/** "Q1: 1=60, 2=40" per line → distributions */
export function parseDistributions(def: SurveyDefinition, text: string): { distributions: Record<string, Record<string, number>>; errors: string[] } {
  const distributions: Record<string, Record<string, number>> = {}, errors: string[] = [];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [ref, rest] = line.split(":");
    const q = ref ? qOf(def, ref) : null;
    if (!q || !rest) { errors.push(`“${line}”: write “Q1: 1=60, 2=40”.`); continue; }
    const w: Record<string, number> = {};
    for (const p of rest.split(",").map((x) => x.trim()).filter(Boolean)) { const [c, n] = p.split("="); if (c && Number(n) >= 0 && q.options.some((o) => String(o.code) === c.trim())) w[c.trim()] = Number(n); else errors.push(`${q.code}: “${p}” is not one of its option codes.`); }
    distributions[q.id] = w;
  }
  return { distributions, errors };
}
/** "Q2 shown when Q1 = 1" / "Q5 hidden when Q2 != 3" / "Q2 shown" per line → expectations */
export function parseExpectations(def: SurveyDefinition, text: string): { expectations: NonNullable<SimulationConfig["expectations"]>; errors: string[] } {
  const expectations: NonNullable<SimulationConfig["expectations"]> = [], errors: string[] = [];
  for (const [i, line] of text.split("\n").map((l) => l.trim()).entries()) {
    if (!line) continue;
    const m = line.match(/^(\S+)\s+(?:is\s+)?(shown|hidden|asked|skipped)(?:\s+(?:when|if)\s+(\S+)\s*(=|!=|>=|<=|>|<)\s*(.+))?$/i);
    const q = m ? qOf(def, m[1]) : null;
    const src = m?.[3] ? qOf(def, m[3]) : null;
    if (!m || !q || (m[3] && !src)) { errors.push(`Expectation line ${i + 1}: write “Q2 shown when Q1 = 1”.`); continue; }
    const op = ({ "=": "eq", "!=": "ne", ">=": "gte", "<=": "lte", ">": "gt", "<": "lt" } as const)[m[4] as "="] ?? "eq";
    expectations.push({
      id: `e${i + 1}`, label: line, question: q.id, expect: /shown|asked/i.test(m[2]) ? "shown" : "hidden",
      ...(src ? { when: { type: "rule", source: { kind: "question", ref: src.id }, operator: op, value: valueOf(m[5]) } as never } : {}),
    });
  }
  return { expectations, errors };
}
