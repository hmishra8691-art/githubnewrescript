import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { promotable, votesFromLessons, type Lesson, type PatternTally, type PlatformVote } from "@rescript/import";

/**
 * SHARED IMPORT PATTERNS IN THE STUDIO (audit roadmap phase 6; the gate is `@rescript/import` platformKnowledge.ts,
 * the tables migration 0135). This file is what the routes and the lesson store call: who votes, when, and as whom.
 *
 * A workspace votes when it adds to its own lessons AND has switched sharing on. Its vote is cast under a keyed
 * hash of its id, so the platform's tables never hold which workspace chose what. Everything here is best effort:
 * an import must not fail because a pattern could not be counted.
 */
export interface PatternStore {
  tallies(): Promise<PatternTally[]>;
  vote(voter: string, votes: readonly PlatformVote[]): Promise<number>;
  unvote(voter: string): Promise<number>;
  decide(key: string, action: "approve" | "reject" | "retire", choice: string | null, by: string | null, note: string | null): Promise<{ ok: true; status: string } | { ok: false; error: string }>;
  sharing(customerId: string): Promise<boolean>;
  setSharing(customerId: string, on: boolean): Promise<void>;
}

/** the name a workspace votes under: the same for every vote of that workspace, and not its id */
export const voterHash = (customerId: string, key: Buffer | string): string => createHmac("sha256", key).update(`pattern-voter|${customerId}`).digest("hex").slice(0, 32);

export function memoryPatternStore(): PatternStore {
  const patterns = new Map<string, { kind: Lesson["kind"]; status: PatternTally["status"]; approvedChoice: string | null; version: number }>();
  const votes = new Map<string, Map<string, string>>();
  const on = new Set<string>();
  const tally = (key: string): PatternTally => {
    const p = patterns.get(key)!; const choices: Record<string, number> = {};
    for (const c of (votes.get(key) ?? new Map()).values()) choices[c] = (choices[c] ?? 0) + 1;
    return { key, kind: p.kind, status: p.status, approvedChoice: p.approvedChoice, version: p.version, choices, workspaces: (votes.get(key) ?? new Map()).size };
  };
  return {
    async tallies() { return [...patterns.keys()].sort().map(tally); },
    async vote(voter, vs) { for (const v of vs) { if (!patterns.has(v.key)) patterns.set(v.key, { kind: v.kind, status: "candidate", approvedChoice: null, version: 0 }); (votes.get(v.key) ?? votes.set(v.key, new Map()).get(v.key)!).set(voter, v.choice); } return vs.length; },
    async unvote(voter) { let n = 0; for (const m of votes.values()) if (m.delete(voter)) n++; return n; },
    async decide(key, action, choice) {
      const p = patterns.get(key); if (!p) return { ok: false, error: "no such pattern" };
      if (action === "approve") {
        const t = tally(key); const gate = promotable({ ...t, status: "candidate" });
        if (!gate.ok || !choice || gate.choice !== choice) return { ok: false, error: gate.ok ? "that is not the choice the workspaces settled on" : gate.why };
        p.status = "approved"; p.approvedChoice = choice; p.version++; return { ok: true, status: "approved" };
      }
      p.status = action === "reject" ? "rejected" : "retired"; return { ok: true, status: p.status };
    },
    async sharing(c) { return on.has(c); },
    async setSharing(c, v) { if (v) on.add(c); else on.delete(c); },
  };
}

const MISSING = /platform_pattern|share_import_patterns|does not exist|schema cache|could not find/i;
export function databasePatternStore(db: SupabaseClient): PatternStore {
  return {
    async tallies() {
      const { data, error } = await db.rpc("rescript_platform_pattern_tallies");
      if (error) { if (MISSING.test(error.message)) return []; throw new Error(error.message); }
      return ((data ?? []) as { key: string; kind: Lesson["kind"]; status: PatternTally["status"]; approved_choice: string | null; version: number; workspaces: number; choices: Record<string, number> | null }[])
        .map((r) => ({ key: r.key, kind: r.kind, status: r.status, approvedChoice: r.approved_choice, version: Number(r.version) || 0, workspaces: Number(r.workspaces) || 0, choices: r.choices ?? {} }));
    },
    async vote(voter, vs) {
      let n = 0;
      for (const v of vs) { const { error } = await db.rpc("rescript_platform_pattern_vote", { p_key: v.key, p_kind: v.kind, p_choice: v.choice, p_voter: voter }); if (!error) n++; else if (!MISSING.test(error.message)) throw new Error(error.message); }
      return n;
    },
    async unvote(voter) { const { data, error } = await db.rpc("rescript_platform_pattern_unvote", { p_voter: voter }); if (error) { if (MISSING.test(error.message)) return 0; throw new Error(error.message); } return Number(data) || 0; },
    async decide(key, action, choice, by, note) {
      const { data, error } = await db.rpc("rescript_platform_pattern_decide", { p_key: key, p_action: action, p_choice: choice, p_by: by, p_note: note });
      return error ? { ok: false, error: error.message } : { ok: true, status: String(data) };
    },
    async sharing(customerId) { const { data, error } = await db.from("customers").select("share_import_patterns").eq("id", customerId).maybeSingle(); return !error && (data as { share_import_patterns?: boolean } | null)?.share_import_patterns === true; },
    async setSharing(customerId, on) { const { error } = await db.from("customers").update({ share_import_patterns: on }).eq("id", customerId); if (error) throw new Error(MISSING.test(error.message) ? "Sharing needs supabase/migrations/0135_platform_patterns.sql, which is not applied yet." : error.message); },
  };
}

/** a workspace's settled lessons as votes — only when it has switched sharing on. Returns how many were cast. */
export async function contribute(store: PatternStore, customerId: string | null, lessons: readonly Lesson[], key: Buffer | string | null): Promise<number> {
  if (!customerId || !key) return 0;
  if (!(await store.sharing(customerId))) return 0;
  const votes = votesFromLessons(lessons);
  return votes.length ? store.vote(voterHash(customerId, key), votes) : 0;
}

/** switching sharing on or off; off withdraws every vote the workspace has cast */
export async function setSharing(store: PatternStore, customerId: string, on: boolean, lessons: readonly Lesson[], key: Buffer | string | null): Promise<{ sharing: boolean; votes: number; withdrawn: number }> {
  await store.setSharing(customerId, on);
  if (!key) return { sharing: on, votes: 0, withdrawn: 0 };
  if (!on) return { sharing: false, votes: 0, withdrawn: await store.unvote(voterHash(customerId, key)) };
  return { sharing: true, votes: await contribute(store, customerId, lessons, key), withdrawn: 0 };
}
