import type { SurveyDefinition } from "@rescript/schema";
import { diffLines, mergeSurveys, type MergeConflict } from "./surveyMerge.js";

/**
 * LIVE CO-EDITING (Level 5 roadmap P7, Phase 3 — 2026-12-03): what an editor does when the survey on the server
 * has moved on under it.
 *
 * Saving is already guarded: a save names the revision it was made on, and the server refuses it when the survey
 * is at a later one. Until now a refusal stopped the editor ("this survey changed elsewhere") and a person had to
 * choose between their work and the other person's. With two people editing at once that happens every few
 * seconds, so the editor reconciles instead:
 *
 *   base     the survey as this editor last had it in step with the server
 *   mine     the survey in this editor now
 *   server   the survey the server holds
 *
 * The two sets of changes since `base` are merged (`mergeSurveys`): the other person's changes come into this
 * editor, this editor's changes stay, and the merged survey is what is saved next, on the server's revision. Where
 * both changed the same thing, THIS editor's value is kept and the conflict is reported to the person, with both
 * values. If the merge would not give a survey that can run, nothing is changed and the old refusal stands.
 */
export interface Reconciled {
  ok: boolean;
  def: SurveyDefinition | null;
  /** how many changes came in from the server's copy */
  incoming: number;
  conflicts: MergeConflict[];
  /** one sentence for the person */
  sentence: string;
  /** the questions the incoming changes touched, for a highlight */
  touched: string[];
  /** true when this editor had nothing of its own: the server's copy is simply taken */
  followed: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** definitions compared without the fields the server stamps (version number, timestamps) */
const core = (d: SurveyDefinition) => ({ ...d, meta: { ...d.meta, updatedAt: undefined, createdAt: undefined } });

export function reconcileStale(base: SurveyDefinition, mine: SurveyDefinition, server: SurveyDefinition, who?: string | null): Reconciled {
  const by = who ? `${who}'s` : "the other editor's";
  if (same(core(mine), core(server))) return { ok: true, def: mine, incoming: 0, conflicts: [], sentence: "The server already has this survey as it is here.", touched: [], followed: false };
  const m = mergeSurveys(base, mine, server, { prefer: "mine" });
  if (!m.ok || !m.def) return { ok: false, def: null, incoming: 0, conflicts: m.conflicts, sentence: m.problem ?? "The two sets of changes could not be merged.", touched: [], followed: false };
  const lines = m.broughtIn ? diffLines(m.broughtIn) : [];
  const touched = [...new Set(lines.map((l) => l.where))];
  const followed = same(core(base), core(mine));
  const n = lines.length, c = m.conflicts.length;
  const sentence = n === 0 && c === 0 ? "Nothing new came in."
    : `${n} change${n === 1 ? "" : "s"} from ${by} copy ${followed ? "shown here" : "merged into yours"}${touched.length ? ` (${touched.slice(0, 5).join(", ")}${touched.length > 5 ? "…" : ""})` : ""}.${c ? ` ${c} thing${c === 1 ? " was" : "s were"} changed by both of you: yours ${c === 1 ? "is" : "are"} kept (${m.conflicts.slice(0, 3).map((x) => `${x.where} ${x.what}`).join("; ")}${c > 3 ? "…" : ""}).` : ""}`;
  return { ok: true, def: m.def, incoming: n, conflicts: m.conflicts, sentence, touched, followed };
}

/* ---- who may write the draft */

export interface DraftWriteFacts {
  /** the caller's membership allows editing the survey */
  canEdit: boolean;
  /** the lock, when one is held and live */
  lock: { sessionId: string; userId: string; live: boolean } | null;
  sessionId: string;
  /** the project's owner switched co-editing on */
  coedit: boolean;
}
export type DraftWriteVerdict = { allowed: true; as: "holder" | "co_editor" } | { allowed: false; reason: "no_capability" | "locked_by_other" | "no_lock" };

/**
 * The exclusive lock still decides who may publish, cut versions and change settings. With co-editing on, a
 * second person who may edit can ALSO save the draft while somebody holds the lock, because a draft save is
 * guarded by its revision and a stale one is reconciled, never overwritten. With nobody holding the lock a
 * co-editor is not one: they take the lock in the ordinary way.
 */
export function draftWriteVerdict(f: DraftWriteFacts): DraftWriteVerdict {
  if (!f.canEdit) return { allowed: false, reason: "no_capability" };
  if (f.lock && f.lock.live && f.lock.sessionId === f.sessionId) return { allowed: true, as: "holder" };
  if (!f.lock || !f.lock.live) return { allowed: false, reason: "no_lock" };
  return f.coedit ? { allowed: true, as: "co_editor" } : { allowed: false, reason: "locked_by_other" };
}
