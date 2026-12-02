/**
 * LEARNING THRESHOLDS (Level 5 roadmap F8, Phase 3 — 2026-12-02).
 *
 * Reviewers decide KEEP or REMOVE on flagged responses. Those decisions are the only labels there are, and until now
 * they changed nothing: a rule reviewers overrule nine times in ten kept its full weight. Two pure functions:
 *
 *   proposeWeights   for each rule, how often reviewers removed a response it fired on, against how often they
 *                    removed any decided response. A rule confidently overruled is PROPOSED a lower weight (or to be
 *                    informational); one that confidently predicts removal a higher one. One bounded step at a time.
 *   ruleDrift        each rule's firing rate in the latest window against the one before, with intervals: a rule
 *                    that suddenly fires on twice the share of completes means the respondents changed, the survey
 *                    changed, or the rule broke — all worth a look before its flags are trusted.
 *
 * NOTHING IS APPLIED. A proposal is a settings change a person accepts (the rule's `weight` in the survey's quality
 * settings); weights never move on their own, because a reviewer who removes everything a rule flags is also
 * training on the rule's own opinion. The proposal says so when the decisions it rests on were all made on
 * responses the rule itself put in the queue.
 *
 * LABELLED DATA. This needs decisions: at least `minDecisions` (30) per rule before anything is proposed. The live
 * system has few; the arithmetic is tested on constructed decisions, not validated on a real reviewing history.
 */
export interface LearnRow {
  sessionId: string;
  completedAt: string | null;
  reviewStatus: string | null;
  flags: { ruleId: string; title?: string; role?: string }[];
}
export interface WeightProposal {
  ruleId: string; title: string;
  decided: number; removed: number;
  /** share of its decided responses that reviewers removed, with a 95% interval */
  precision: number; low: number; high: number;
  /** share of ALL decided responses that were removed */
  baseline: number;
  currentWeight: number;
  proposedWeight: number | null;
  proposeInformational: boolean;
  action: "lower" | "raise" | "inform" | "keep";
  reading: string;
}
const wilson = (k: number, n: number, z = 1.96): [number, number] => {
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function proposeWeights(rows: LearnRow[], current: Record<string, { weight?: number; role?: string } | undefined> = {}, opts: { minDecisions?: number } = {}): { proposals: WeightProposal[]; decided: number; baseline: number | null; settings: Record<string, { weight?: number; role?: "informational" }>; note: string } {
  const min = opts.minDecisions ?? 30;
  const decidedRows = rows.filter((r) => r.reviewStatus === "KEEP" || r.reviewStatus === "REMOVE");
  const baseline = decidedRows.length ? decidedRows.filter((r) => r.reviewStatus === "REMOVE").length / decidedRows.length : null;
  const by = new Map<string, { title: string; removed: number; kept: number }>();
  for (const r of decidedRows) for (const f of new Map(r.flags.filter((x) => x.role !== "informational").map((x) => [x.ruleId, x])).values()) {
    const e = by.get(f.ruleId) ?? { title: f.title ?? f.ruleId, removed: 0, kept: 0 };
    if (r.reviewStatus === "REMOVE") e.removed++; else e.kept++;
    by.set(f.ruleId, e);
  }
  const proposals: WeightProposal[] = [];
  const settings: Record<string, { weight?: number; role?: "informational" }> = {};
  for (const [ruleId, e] of by) {
    const n = e.removed + e.kept;
    if (n < min) continue;
    const [low, high] = wilson(e.removed, n);
    const cur = current[ruleId]?.weight ?? 1;
    let action: WeightProposal["action"] = "keep", proposedWeight: number | null = null, inform = false;
    if (high < 0.1) { action = "inform"; inform = true; }
    else if (high < 0.25) { action = "lower"; proposedWeight = Math.max(0.25, r3(cur * 0.5)); if (proposedWeight === cur) action = "keep"; }
    else if (low > 0.75) { action = "raise"; proposedWeight = Math.min(2, r3(cur * 1.25)); if (proposedWeight === cur) action = "keep"; }
    const reading = action === "inform" ? `Reviewers removed ${e.removed} of ${n} responses it fired on (${pct(e.removed / n)}, at most ${pct(high)}). It is overruled almost every time: proposed to inform only, so it stops moving the classification.`
      : action === "lower" ? `Reviewers removed ${e.removed} of ${n} (${pct(e.removed / n)}, at most ${pct(high)}): mostly kept. Proposed weight ${cur} → ${proposedWeight}.`
      : action === "raise" ? `Reviewers removed ${e.removed} of ${n} (${pct(e.removed / n)}, at least ${pct(low)}): it predicts removal. Proposed weight ${cur} → ${proposedWeight}.`
      : `Reviewers removed ${e.removed} of ${n} (${pct(e.removed / n)}, ${pct(low)}–${pct(high)}): no change proposed.`;
    proposals.push({ ruleId, title: e.title, decided: n, removed: e.removed, precision: r3(e.removed / n), low: r3(low), high: r3(high), baseline: r3(baseline ?? 0), currentWeight: cur, proposedWeight: action === "lower" || action === "raise" ? proposedWeight : null, proposeInformational: inform, action, reading });
    if (action === "lower" || action === "raise") settings[ruleId] = { weight: proposedWeight! };
    if (action === "inform") settings[ruleId] = { role: "informational" };
  }
  const waiting = [...by.values()].filter((e) => e.removed + e.kept < min).length;
  return {
    proposals: proposals.sort((a, b) => (a.action === "keep" ? 1 : 0) - (b.action === "keep" ? 1 : 0) || b.decided - a.decided), decided: decidedRows.length, baseline: baseline == null ? null : r3(baseline), settings,
    note: `${decidedRows.length} decided response${decidedRows.length === 1 ? "" : "s"}; ${proposals.length} rule${proposals.length === 1 ? "" : "s"} with ${min} or more decisions${waiting ? `, ${waiting} more with too few to judge` : ""}. Proposals are never applied on their own. Reviewers mostly see what the rules flagged, so a high removal share partly reflects the rule's own opinion.`,
  };
}

export interface RuleDrift {
  ruleId: string; title: string;
  recent: { fired: number; of: number; rate: number; low: number; high: number };
  before: { fired: number; of: number; rate: number; low: number; high: number };
  direction: "up" | "down";
  reading: string;
}
/**
 * Firing rates in the latest window against the window before it. Reported only when both windows hold at least
 * `minPerWindow` assessed completes and the two intervals do not overlap. "all" is the share with any classifying flag.
 */
export function ruleDrift(rows: LearnRow[], opts: { windowDays?: number; minPerWindow?: number; now?: Date } = {}): { drifts: RuleDrift[]; windows: { recent: number; before: number; days: number }; note: string } {
  const days = opts.windowDays ?? 7, min = opts.minPerWindow ?? 50;
  const dated = rows.filter((r) => r.completedAt && Number.isFinite(Date.parse(r.completedAt)));
  const end = (opts.now ?? new Date(Math.max(0, ...dated.map((r) => Date.parse(r.completedAt!))))).getTime();
  const span = days * 86_400_000;
  const recent = dated.filter((r) => Date.parse(r.completedAt!) > end - span && Date.parse(r.completedAt!) <= end);
  const before = dated.filter((r) => Date.parse(r.completedAt!) > end - 2 * span && Date.parse(r.completedAt!) <= end - span);
  const windows = { recent: recent.length, before: before.length, days };
  if (recent.length < min || before.length < min) return { drifts: [], windows, note: `Drift needs ${min} assessed completes in each ${days}-day window; there are ${recent.length} and ${before.length}.` };
  const titles = new Map<string, string>();
  const count = (rs: LearnRow[]) => { const m = new Map<string, number>(); for (const r of rs) { const ids = new Set(r.flags.filter((f) => f.role !== "informational").map((f) => f.ruleId)); if (ids.size) m.set("all", (m.get("all") ?? 0) + 1); for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1); for (const f of r.flags) titles.set(f.ruleId, f.title ?? f.ruleId); } return m; };
  const a = count(recent), b = count(before);
  const drifts: RuleDrift[] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const ka = a.get(id) ?? 0, kb = b.get(id) ?? 0;
    const [la, ha] = wilson(ka, recent.length), [lb, hb] = wilson(kb, before.length);
    if (!(la > hb || ha < lb)) continue;
    const title = id === "all" ? "Any classifying rule" : titles.get(id) ?? id;
    const direction = la > hb ? "up" as const : "down" as const;
    drifts.push({ ruleId: id, title, direction, recent: { fired: ka, of: recent.length, rate: r3(ka / recent.length), low: r3(la), high: r3(ha) }, before: { fired: kb, of: before.length, rate: r3(kb / before.length), low: r3(lb), high: r3(hb) },
      reading: `${title}: fired on ${pct(ka / recent.length)} of completes in the last ${days} days (${ka} of ${recent.length}) against ${pct(kb / before.length)} in the ${days} before (${kb} of ${before.length}). ${direction === "up" ? "More of the sample is tripping it: a new source, a changed survey, or the rule itself. Look before trusting its flags." : "It fires far less than it did: check that what it reads (telemetry, a question) is still being recorded."}` });
  }
  return { drifts: drifts.sort((x, y) => Math.abs(y.recent.rate - y.before.rate) - Math.abs(x.recent.rate - x.before.rate)), windows, note: drifts.length ? `${drifts.length} rule${drifts.length === 1 ? "" : "s"} moved between the two windows.` : "No rule's firing rate moved between the two windows." };
}
