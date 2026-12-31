import type { ClarificationOption } from "./clarify.js";
import { choiceInWords, choiceSignature, settled, type LearnedClarification, type Lesson } from "./learning.js";

/**
 * WHAT WORKSPACES AGREE ON, SHARED — THROUGH A GATE (platform audit 2026-12-30, roadmap phase 6).
 *
 * `learning.ts` lets one workspace's own earlier answers come first on its next import. This is the step above it:
 * when several workspaces, independently, have each SETTLED the same kind of question the same way, that agreement
 * can be offered to a workspace that has no history of its own — but only as a pattern, only after a person
 * approved it, and never carrying anything a customer wrote.
 *
 * THE GATE, in order (each is a function here or a column in migration 0135):
 *   1. settled       a workspace votes only with a lesson its own rule has settled (seen often, mostly one way)
 *   2. content-free  the key and the choice are checked against a fixed shape — a kind, a platform, a source
 *                    type, a choice: short tokens, no spaces, nothing that could be a sentence. What does not fit
 *                    is not shared (`shareableKey`, `shareableChoice`)
 *   3. opted in      the workspace has switched sharing on (customers.share_import_patterns); the default is off
 *   4. independent   one vote per workspace per pattern, counted by a keyed hash of the workspace, so the table
 *                    says how many and never which
 *   5. enough        `PROMOTION_RULES`: at least three workspaces, three quarters of them on one choice
 *   6. approved      a platform administrator approves the leading choice; the approval is recorded with who and
 *                    when and a version, and can be withdrawn
 *
 * WHAT IS OFFERED is the approved choice put first for a question the workspace has no settled answer to, with a
 * sentence saying where it comes from. The workspace's own history always wins; the importer's own recommendation
 * stays in the list; nothing is decided for the person. Pure.
 */
export const PROMOTION_RULES = { minWorkspaces: 3, agreeAbove: 0.75 } as const;

const TOKEN = /^[A-Za-z0-9_.+-]{1,48}$/;
const KEY_HEADS = new Set(["clarification", "type"]);
/** `clarification:<kind>:<platform>` or `type:<platform>:<source type>:<imported as>` — tokens only */
export function shareableKey(key: string): boolean {
  const parts = String(key).split(":");
  return parts.length >= 3 && parts.length <= 4 && KEY_HEADS.has(parts[0]!) && parts.every((p) => TOKEN.test(p)) && (parts[0] === "clarification" ? parts.length === 3 : parts.length === 4);
}
/** `randomize:fix_special`, `embedded:url`, `keep`, `to:numeric` — tokens only */
export function shareableChoice(choice: string): boolean {
  const parts = String(choice).split(":");
  return parts.length >= 1 && parts.length <= 3 && parts.every((p) => TOKEN.test(p));
}

export interface PlatformVote { key: string; kind: Lesson["kind"]; choice: string }
/** the votes a workspace's lessons carry: one per lesson its own rule has settled, when it can be shared at all */
export function votesFromLessons(lessons: readonly Lesson[]): PlatformVote[] {
  const out: PlatformVote[] = [];
  for (const l of lessons) {
    const use = settled(l);
    if (use && shareableKey(l.key) && shareableChoice(use.choice)) out.push({ key: l.key, kind: l.kind, choice: use.choice });
  }
  return out;
}

export type PatternStatus = "candidate" | "approved" | "rejected" | "retired";
export interface PatternTally {
  key: string; kind: Lesson["kind"]; status: PatternStatus;
  /** workspaces per choice */
  choices: Record<string, number>;
  workspaces: number;
  approvedChoice?: string | null; version: number;
}
export function leadingChoice(t: Pick<PatternTally, "choices" | "workspaces">): { choice: string; workspaces: number; share: number } | null {
  const [choice, n] = Object.entries(t.choices).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [];
  return choice && n ? { choice, workspaces: n, share: t.workspaces ? n / t.workspaces : 0 } : null;
}
/** may an administrator approve this now, and if not, what is missing */
export function promotable(t: PatternTally): { ok: boolean; why: string; choice?: string } {
  if (!shareableKey(t.key)) return { ok: false, why: "the pattern's key is not of the shape that may be shared" };
  const lead = leadingChoice(t);
  if (!lead) return { ok: false, why: "no workspace has voted" };
  if (!shareableChoice(lead.choice)) return { ok: false, why: "the leading choice is not of the shape that may be shared" };
  if (t.workspaces < PROMOTION_RULES.minWorkspaces) return { ok: false, why: `${t.workspaces} of the ${PROMOTION_RULES.minWorkspaces} workspaces needed have settled this` };
  if (lead.share < PROMOTION_RULES.agreeAbove) return { ok: false, why: `workspaces disagree: the leading choice has ${lead.workspaces} of ${t.workspaces}` };
  return { ok: true, why: `${lead.workspaces} of ${t.workspaces} workspaces settled on the same choice`, choice: lead.choice };
}

export interface SharedClarification extends LearnedClarification { shared?: { workspaces: number; of: number; version: number } }
export interface PatternUse { key: string; choice: string; workspaces: number; of: number; version: number }
const plat = (p: string | null | undefined) => (p && /^[a-z0-9_]{1,30}$/i.test(p) ? p.toLowerCase() : "unknown");

/**
 * Approved patterns on the open questions the workspace's own history did not answer (those carry `learned` and
 * are left alone). The approved choice goes first; the importer's recommendation stays as the first alternative.
 */
export function applyPlatformPatterns(clarifications: readonly LearnedClarification[], patterns: readonly PatternTally[], platform: string | null | undefined): { clarifications: SharedClarification[]; used: PatternUse[] } {
  const by = new Map(patterns.filter((p) => p.status === "approved" && p.approvedChoice && shareableKey(p.key) && shareableChoice(p.approvedChoice)).map((p) => [p.key, p]));
  const used: PatternUse[] = [];
  const out = clarifications.map((c): SharedClarification => {
    if (c.learned) return c;
    const p = by.get(`clarification:${c.kind}:${plat(platform)}`);
    if (!p) return c;
    const options: ClarificationOption[] = [...(c.recommended ? [c.recommended] : []), ...c.alternatives];
    const pick = options.find((o) => choiceSignature(o.decision) === p.approvedChoice);
    if (!pick) return c;
    const n = p.choices[p.approvedChoice!] ?? 0;
    used.push({ key: p.key, choice: p.approvedChoice!, workspaces: n, of: p.workspaces, version: p.version });
    const because = `Other workspaces that settled this question chose to ${choiceInWords(p.approvedChoice!)} (${n} of ${p.workspaces}). It is a shared pattern, approved by the platform's administrators; your own choices replace it once you have made them.`;
    const shared = { workspaces: n, of: p.workspaces, version: p.version };
    if (c.recommended === pick) return { ...c, because: c.because ? `${c.because} ${because}` : because, shared };
    return { ...c, recommended: pick, because, suggestedBy: undefined, alternatives: options.filter((o) => o !== pick), shared };
  });
  return { clarifications: out, used };
}
