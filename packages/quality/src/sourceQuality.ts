import type { QualityAssessment } from "./types.js";
import { DEFAULT_CLUSTER_CONFIG, KIND_WEIGHT } from "./cluster.js";

/**
 * A SURVEY'S RESPONSES BY WHERE THEY CAME FROM (Level 5 roadmap, Phase 3 — 2026-12-02): three things read from the
 * same rows — every response with its stored assessment, the reviewer's decision, and the source (panel) it arrived
 * through.
 *
 *   F9   coordinatedGroups    one graph per survey over shared devices, networks, timing and answers, with typed
 *                             edges, closed into groups a reviewer decides once
 *   F10  supplierScorecards   fraud and quality rates per source, each with its interval, compared with the rest
 *   F12  reconciliationFile   per source, the completes a reviewer rejected and the reason for each, as a file
 *
 * WHAT COUNTS AS WHAT. "Rejected" is a person's decision (review status REMOVE) and nothing else: a classification
 * alone rejects nobody, here as in settlement. "Flagged" is the machine's reading (verdict FLAGGED). Both are
 * reported, never merged. Test responses are left out.
 */
export interface SourceRow {
  sessionId: string;
  /** the panel the response arrived through (panel_entries.panel_key); null for a direct or open link */
  source: string | null;
  /** the source's own participant id */
  pid: string | null;
  status: string;
  isTest?: boolean;
  startedAt: string | null;
  completedAt: string | null;
  reviewStatus: string | null;
  reviewedAt?: string | null;
  assessment: QualityAssessment | null;
  /** F7: the adaptive challenges this response was shown (from its telemetry), when any */
  challenges?: { passed: boolean }[] | null;
}
const live = (rows: SourceRow[]) => rows.filter((r) => !r.isTest);
const wilson = (k: number, n: number, z = 1.96): [number, number] | null => {
  if (!n) return null;
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const pct = (x: number) => `${Math.round(x * 100)}%`;

/* ================================================================== F9 — coordinated groups */

export type EdgeKind = "device" | "network" | "timing" | "answers";
export interface GroupConfig {
  /** a group smaller than this is a pair or a coincidence */
  minSize: number;
  /** a device / network / path shared by more responses than this, or by more than this share of the survey, is infrastructure: no edge */
  maxPerSignal: number; maxShare: number;
  /** two durations within this ratio of each other count as the same timing */
  durationTolerance: number;
  burstWindowMinutes: number;
  minScore: number;
}
export const DEFAULT_GROUP_CONFIG: GroupConfig = Object.freeze({ minSize: 3, maxPerSignal: DEFAULT_CLUSTER_CONFIG.maxIdentitiesPerSignal, maxShare: 0.2, durationTolerance: 0.1, burstWindowMinutes: 60, minScore: 40 });
export interface CoordinatedGroup {
  id: string;
  members: string[];
  size: number;
  /** pairs held together by each kind of link */
  edges: Record<EdgeKind, number>;
  kinds: EdgeKind[];
  devices: number; networks: number;
  /** 0–1: the mean strength of the links (a rare shared signal is strong, a common one weak) */
  cohesion: number;
  /** the most members that completed inside one burst window */
  burst: number;
  firstCompletedAt: string | null; lastCompletedAt: string | null;
  sources: { source: string | null; members: number }[];
  /** what reviewers have decided so far */
  removed: number; kept: number;
  score: number;
  why: string;
}

const hashIds = (ids: string[]) => { let h = 0x811c9dc5; for (const id of [...ids].sort()) { for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); } h = Math.imul(h ^ 0x5f, 0x01000193); } return `g_${(h >>> 0).toString(16).padStart(8, "0")}`; };

/**
 * The survey's coordination graph. An edge between two responses carries WHY: the same device, the same network,
 * the same path through the survey in the same time, or answers too alike to be chance (the similarity links the
 * assessment already holds). A shared signal is weighted by how rare it is (1 / log2 of how many share it) and
 * dropped when it is infrastructure. Two responses are LINKED by a device or by answers, or by any two kinds
 * together — a shared network alone, or the same timing alone, links nobody (an office, a short linear survey).
 */
export function coordinatedGroups(all: SourceRow[], config: Partial<GroupConfig> = {}): CoordinatedGroup[] {
  const cfg: GroupConfig = { ...DEFAULT_GROUP_CONFIG, ...config };
  const rows = live(all).filter((r) => r.assessment);
  const byId = new Map(rows.map((r) => [r.sessionId, r]));
  const cap = Math.min(cfg.maxPerSignal, Math.max(2, Math.floor(rows.length * cfg.maxShare)));
  const pairs = new Map<string, { a: string; b: string; w: Partial<Record<EdgeKind, number>> }>();
  const edge = (a: string, b: string, kind: EdgeKind, w: number) => {
    if (a === b || w <= 0 || !byId.has(a) || !byId.has(b)) return;
    const [x, y] = a < b ? [a, b] : [b, a];
    const e = pairs.get(`${x}|${y}`) ?? { a: x, b: y, w: {} };
    e.w[kind] = Math.max(e.w[kind] ?? 0, Math.min(1, w));
    pairs.set(`${x}|${y}`, e);
  };
  const bucket = (key: (r: SourceRow) => string | null | undefined) => { const m = new Map<string, SourceRow[]>(); for (const r of rows) { const k = key(r); if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(r); } return m; };
  const each = (m: Map<string, SourceRow[]>, kind: EdgeKind, base: number, ok: (a: SourceRow, b: SourceRow) => boolean = () => true) => {
    for (const g of m.values()) {
      if (g.length < 2 || g.length > cap) continue;
      const w = base / Math.log2(g.length);
      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (ok(g[i], g[j])) edge(g[i].sessionId, g[j].sessionId, kind, w);
    }
  };
  each(bucket((r) => r.assessment!.system?.SYSTEM_DEVICE_HASH), "device", KIND_WEIGHT.device);
  each(bucket((r) => r.assessment!.system?.SYSTEM_IP_HASH), "network", KIND_WEIGHT.network);
  const dur = (r: SourceRow) => Number(r.assessment!.system?.SYSTEM_TOTAL_DURATION) || 0;
  each(bucket((r) => r.assessment!.system?.SYSTEM_NAV_FINGERPRINT), "timing", KIND_WEIGHT.behaviour, (a, b) => dur(a) > 0 && dur(b) > 0 && Math.abs(dur(a) - dur(b)) / Math.max(dur(a), dur(b)) <= cfg.durationTolerance);
  for (const r of rows) for (const s of r.assessment!.cluster?.similarSessionIds ?? []) edge(r.sessionId, s, "answers", 0.9);

  /* link, then close into groups */
  const parent = new Map<string, string>();
  const find = (x: string): string => { const p = parent.get(x); if (p === undefined) { parent.set(x, x); return x; } if (p === x) return x; const root = find(p); parent.set(x, root); return root; };
  const linked: { a: string; b: string; w: Partial<Record<EdgeKind, number>>; strength: number }[] = [];
  for (const e of pairs.values()) {
    const kinds = Object.keys(e.w) as EdgeKind[];
    if (!(kinds.includes("device") || kinds.includes("answers") || kinds.length >= 2)) continue;
    const strength = 1 - kinds.reduce((p, k) => p * (1 - e.w[k]!), 1);
    linked.push({ ...e, strength });
    parent.set(find(e.a), find(e.b));
  }
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) { const root = find(id); (groups.get(root) ?? groups.set(root, []).get(root)!).push(id); }

  const out: CoordinatedGroup[] = [];
  for (const members of groups.values()) {
    if (members.length < cfg.minSize) continue;
    const set = new Set(members);
    const mine = linked.filter((e) => set.has(e.a) && set.has(e.b));
    const edges: Record<EdgeKind, number> = { device: 0, network: 0, timing: 0, answers: 0 };
    for (const e of mine) for (const k of Object.keys(e.w) as EdgeKind[]) edges[k]++;
    const kinds = (Object.keys(edges) as EdgeKind[]).filter((k) => edges[k] > 0);
    const cohesion = mine.reduce((s, e) => s + e.strength, 0) / Math.max(1, mine.length);
    const rs = members.map((m) => byId.get(m)!);
    const times = rs.map((r) => (r.completedAt ? Date.parse(r.completedAt) : NaN)).filter(Number.isFinite).sort((a, b) => a - b);
    let burst = times.length ? 1 : 0;
    for (let i = 0, j = 0; i < times.length; i++) { while (times[i] - times[j] > cfg.burstWindowMinutes * 60_000) j++; burst = Math.max(burst, i - j + 1); }
    const srcCount = new Map<string | null, number>();
    for (const r of rs) srcCount.set(r.source, (srcCount.get(r.source) ?? 0) + 1);
    const devices = new Set(rs.map((r) => r.assessment!.system?.SYSTEM_DEVICE_HASH).filter(Boolean)).size;
    const networks = new Set(rs.map((r) => r.assessment!.system?.SYSTEM_IP_HASH).filter(Boolean)).size;
    const score = Math.round(100 * (0.45 * cohesion + 0.25 * Math.min(1, kinds.length / 3) + 0.2 * (burst / members.length) + 0.1 * Math.min(1, members.length / 10)));
    if (score < cfg.minScore) continue;
    const names: Record<EdgeKind, string> = { device: "the same device", network: "the same network", timing: "the same path in the same time", answers: "near-identical answers" };
    const top = [...srcCount.entries()].sort((a, b) => b[1] - a[1])[0];
    out.push({
      id: hashIds(members), members: [...members].sort(), size: members.length, edges, kinds, devices, networks, cohesion: r3(cohesion), burst,
      firstCompletedAt: times.length ? new Date(times[0]).toISOString() : null, lastCompletedAt: times.length ? new Date(times[times.length - 1]).toISOString() : null,
      sources: [...srcCount.entries()].map(([source, n]) => ({ source, members: n })).sort((a, b) => b.members - a.members),
      removed: rs.filter((r) => r.reviewStatus === "REMOVE").length, kept: rs.filter((r) => r.reviewStatus === "KEEP").length, score,
      why: `${members.length} responses linked by ${kinds.map((k) => `${names[k]} (${edges[k]} pair${edges[k] === 1 ? "" : "s"})`).join(", ")}${devices && devices < members.length ? `; ${members.length} responses on ${devices} device${devices === 1 ? "" : "s"}` : ""}${burst >= 3 && burst >= members.length * 0.6 ? `; ${burst} completed within ${cfg.burstWindowMinutes} minutes` : ""}${top && top[1] === members.length && top[0] ? `; all from ${top[0]}` : ""}.`,
    });
  }
  return out.sort((a, b) => b.score - a.score || b.size - a.size);
}

/* ================================================================== F10 — supplier scorecards */

export interface Rate { count: number; of: number; rate: number | null; low: number | null; high: number | null }
export interface SourceScorecard {
  source: string | null;
  label: string;
  completes: number; assessed: number;
  /** the machine's reading: verdict FLAGGED among the assessed */
  flagged: Rate;
  /** people's decisions: removed by a reviewer, among completes */
  removed: Rate;
  /** flagged and not yet decided */
  awaitingReview: number;
  /** members of a coordinated group */
  inGroups: Rate;
  /** a failed adaptive challenge, among those shown one */
  challengesFailed: Rate;
  /** the rules that fired most among its flagged responses */
  topReasons: { ruleId: string; title: string; responses: number }[];
  /** against every other source together */
  standing: "too_few" | "worse" | "in_line" | "better";
  reading: string;
}
const rate = (k: number, n: number): Rate => { const w = wilson(k, n); return { count: k, of: n, rate: n ? r3(k / n) : null, low: w ? r3(w[0]) : null, high: w ? r3(w[1]) : null }; };

/**
 * Fraud and quality per source. A source is judged against all the others together, and only called worse (or
 * better) when its interval lies wholly above (below) theirs and it has at least `minAssessed` assessed completes:
 * a source with twelve completes and three flags is "too few to judge", not a bad supplier.
 */
export function supplierScorecards(all: SourceRow[], groups: CoordinatedGroup[] = [], opts: { minAssessed?: number } = {}): SourceScorecard[] {
  const min = opts.minAssessed ?? 30;
  const rows = live(all).filter((r) => r.status === "complete");
  const grouped = new Set(groups.flatMap((g) => g.members));
  const flaggedOf = (rs: SourceRow[]) => rs.filter((r) => r.assessment?.verdict === "FLAGGED");
  const keys = [...new Set(rows.map((r) => r.source))];
  return keys.map((source) => {
    const mine = rows.filter((r) => r.source === source), rest = rows.filter((r) => r.source !== source);
    const assessed = mine.filter((r) => r.assessment), restAssessed = rest.filter((r) => r.assessment);
    const fl = flaggedOf(assessed);
    const flagged = rate(fl.length, assessed.length);
    const others = rate(flaggedOf(restAssessed).length, restAssessed.length);
    const challenged = mine.map((r) => r.challenges ?? []).filter((c) => c.length);
    const reasons = new Map<string, { title: string; n: number }>();
    for (const r of fl) for (const f of new Map((r.assessment!.flags ?? []).map((x) => [x.ruleId, x])).values()) { const e = reasons.get(f.ruleId) ?? { title: f.title, n: 0 }; e.n++; reasons.set(f.ruleId, e); }
    let standing: SourceScorecard["standing"] = "in_line";
    if (assessed.length < min) standing = "too_few";
    else if (others.of >= min && flagged.low! > others.high!) standing = "worse";
    else if (others.of >= min && flagged.high! < others.low!) standing = "better";
    const label = source ?? "Direct / open link";
    const base = `${fl.length} of ${assessed.length} assessed completes flagged (${flagged.rate == null ? "–" : pct(flagged.rate)}${flagged.low != null ? `, 95% interval ${pct(flagged.low)}–${pct(flagged.high!)}` : ""})`;
    const reading = standing === "too_few" ? `${label}: ${assessed.length} assessed complete${assessed.length === 1 ? "" : "s"} — too few to judge (${min} needed).`
      : standing === "worse" ? `${label}: ${base}, above every other source together (${pct(others.rate!)}, ${pct(others.low!)}–${pct(others.high!)}). Review its flagged responses before taking more sample from it.`
      : standing === "better" ? `${label}: ${base}, below the other sources together (${pct(others.rate!)}).`
      : `${label}: ${base}${others.of >= min ? `; the other sources together ${pct(others.rate!)} — no clear difference` : "; no other source has enough completes to compare with"}.`;
    return {
      source, label, completes: mine.length, assessed: assessed.length, flagged,
      removed: rate(mine.filter((r) => r.reviewStatus === "REMOVE").length, mine.length),
      awaitingReview: fl.filter((r) => r.reviewStatus !== "KEEP" && r.reviewStatus !== "REMOVE").length,
      inGroups: rate(mine.filter((r) => grouped.has(r.sessionId)).length, mine.length),
      challengesFailed: rate(challenged.filter((c) => c.some((x) => !x.passed)).length, challenged.length),
      topReasons: [...reasons.entries()].map(([ruleId, e]) => ({ ruleId, title: e.title, responses: e.n })).sort((a, b) => b.responses - a.responses).slice(0, 5),
      standing, reading,
    };
  }).sort((a, b) => b.completes - a.completes);
}

/* ================================================================== F12 — reconciliation file */

/** what a supplier is told: the kind of problem, never the rule's thresholds */
export const VENDOR_REASONS: Record<string, string> = {
  timing: "Completed too fast (speeding)", matrix: "Straight-lined or patterned grid answers", pattern: "Patterned answers", consistency: "Inconsistent answers",
  attention: "Failed an attention check", open_end: "Poor-quality open-ended answers", interaction: "Automated or scripted behaviour", navigation: "Automated or scripted behaviour",
  device: "Automated or scripted behaviour", bot: "Automated or scripted behaviour", network: "Network or location risk", duplicate: "Duplicate entry", cluster: "Coordinated entries",
  screener: "Screener answers contradicted later", custom: "Project-specific quality rule",
};
export interface ReconciliationLine { participantId: string; status: "rejected" | "held_for_review"; reasons: string[]; decidedAt: string | null }
export interface Reconciliation {
  source: string;
  completes: number; accepted: number; rejected: number; held: number;
  /** rejected or held responses with no participant id from the source: they cannot be reconciled line by line */
  unmatched: number;
  lines: ReconciliationLine[];
  fileName: string;
  csv: string;
}
const cell = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/**
 * One source's reconciliation: every complete a reviewer rejected, and every one still held for review, with the
 * reasons in words a supplier can act on. Rejected = a reviewer's REMOVE. Held = flagged and not yet decided: not
 * rejected, and listed apart so a supplier is not told a complete failed before anyone looked. Reasons come from
 * the rules that could move the classification (informational ones are left out); a rejection with none says
 * "Reviewer decision".
 */
export function reconciliationFile(all: SourceRow[], source: string, o: { surveyCode: string; generatedAt: string }): Reconciliation {
  const rows = live(all).filter((r) => r.source === source && r.status === "complete");
  const reasonsOf = (r: SourceRow): string[] => {
    const flags = (r.assessment?.flags ?? []).filter((f) => (f as { role?: string }).role !== "informational").sort((a, b) => b.riskPoints - a.riskPoints);
    const words = [...new Set(flags.map((f) => VENDOR_REASONS[f.category] ?? "Quality rule"))].slice(0, 4);
    return words.length ? words : ["Reviewer decision"];
  };
  const rejected = rows.filter((r) => r.reviewStatus === "REMOVE");
  const held = rows.filter((r) => r.reviewStatus !== "REMOVE" && r.reviewStatus !== "KEEP" && r.assessment?.verdict === "FLAGGED");
  const line = (r: SourceRow, status: ReconciliationLine["status"]): ReconciliationLine => ({ participantId: r.pid!, status, reasons: status === "held_for_review" ? ["Under review — not rejected"] : reasonsOf(r), decidedAt: status === "rejected" ? r.reviewedAt ?? null : null });
  const lines = [...rejected.filter((r) => r.pid).map((r) => line(r, "rejected")), ...held.filter((r) => r.pid).map((r) => line(r, "held_for_review"))];
  const unmatched = [...rejected, ...held].filter((r) => !r.pid).length;
  const head = [
    ["Survey", o.surveyCode], ["Source", source], ["Generated", o.generatedAt],
    ["Completes", rows.length], ["Accepted", rows.length - rejected.length - held.length], ["Rejected", rejected.length], ["Held for review", held.length],
    ...(unmatched ? [["Without a participant id (not listed)", unmatched]] : []),
  ].map((r) => r.map(cell).join(","));
  const body = [["participant_id", "status", "reasons", "decided_at"].join(","), ...lines.map((l) => [l.participantId, l.status, l.reasons.join("; "), l.decidedAt ?? ""].map(cell).join(","))];
  const safe = (s: string) => s.replace(/[^\w.-]+/g, "_");
  return { source, completes: rows.length, accepted: rows.length - rejected.length - held.length, rejected: rejected.length, held: held.length, unmatched, lines, fileName: `${safe(o.surveyCode)}-${safe(source)}-reconciliation-${o.generatedAt.slice(0, 10)}.csv`, csv: [...head, "", ...body].join("\r\n") + "\r\n" };
}
