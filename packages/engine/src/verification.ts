import type { Question, SurveyDefinition } from "@rescript/schema";
import type { ResponseState } from "./state.js";
import { lookupAnswer } from "./state.js";

/**
 * A VERIFICATION QUESTION (2026-12-10) — "show you are a person", as a question the author places in the survey.
 *
 * The survey already challenges doubtful sessions by itself (quality `adaptiveChallenge`) and can challenge every
 * visitor at the link (deployment `botChallenge`). What it lacked is the thing a Qualtrics captcha question is: a
 * check at a PLACE the author chose, that every respondent meets. This is that, built from what the page can do
 * without fetching anything from a third party:
 *
 *   typed   "Please type this word: lantern" — the word is drawn as a small picture, letter by letter.
 *   count   "How many circles are in the picture?" — three to seven shapes, drawn here.
 *
 * The task is chosen from the response seed and the question's id, so it is the same on a reload, a resume and in
 * the server's replay, and a reviewer can see exactly what was shown. `gradeVerification` is forgiving about case
 * and stray spaces, and about a number written as a word.
 *
 * WHAT IT STOPS. A script that fills fields by position or with stock text, and a careless click-through. It does
 * not stop a person paid to click, nor a language-model agent driving a real browser — nothing drawn on a page
 * does — and it does not claim to. It is one signal among the quality engine's, not a guarantee.
 */
export type VerificationKind = "typed" | "count";
export interface VerificationTask {
  kind: VerificationKind;
  /** what the respondent is asked, as plain text */
  prompt: string;
  /** the answer that passes */
  expect: string;
  /** typed: the word to draw; count: how many shapes to draw, and which */
  word?: string;
  count?: number;
  shape?: "circle" | "square" | "triangle";
}

const WORDS = ["lantern", "garden", "window", "pencil", "river", "orange", "bridge", "candle", "forest", "silver", "planet", "basket", "pillow", "harbor", "meadow", "ticket", "violin", "saddle", "marble", "copper"];
const SHAPES = ["circle", "square", "triangle"] as const;
const NUMBER_WORDS: Record<string, string> = { three: "3", four: "4", five: "5", six: "6", seven: "7" };

function hash(seed: number, text: string): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return h >>> 0;
}

/** the verification settings of a question, when it is one (an open-text question with `settings.verification`) */
export function verificationOf(q: Pick<Question, "type" | "settings"> | null | undefined): { kind: VerificationKind; onFail: "block" | "flag" } | null {
  const v = (q?.settings as { verification?: { kind?: string; onFail?: string } } | undefined)?.verification;
  if (!q || !v || (q.type !== "open_text" && q.type !== "long_text")) return null;
  return { kind: v.kind === "count" ? "count" : "typed", onFail: v.onFail === "flag" ? "flag" : "block" };
}

/** the task one respondent gets on one verification question; null when the question is not one */
export function verificationTask(q: Pick<Question, "id" | "type" | "settings">, seed: number): VerificationTask | null {
  const v = verificationOf(q);
  if (!v) return null;
  const h = hash(seed >>> 0, q.id);
  if (v.kind === "count") {
    const count = 3 + (h % 5), shape = SHAPES[(h >>> 8) % SHAPES.length];
    return { kind: "count", prompt: `How many ${shape}s are in the picture? Type the number.`, expect: String(count), count, shape };
  }
  const word = WORDS[h % WORDS.length];
  return { kind: "typed", prompt: "Please type the word shown in the picture.", expect: word, word };
}

/** does this answer pass? Case, spaces and a number written as a word do not matter. */
export function gradeVerification(task: VerificationTask, value: unknown): boolean {
  const said = String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!said) return false;
  if (task.kind === "count") return (NUMBER_WORDS[said] ?? said.replace(/[^0-9]/g, "")) === task.expect;
  return said.replace(/[^a-z]/g, "") === task.expect;
}

/**
 * Where the interview stands on verification: the questions answered so far, and which of them failed. `verified`
 * is what the `verified` behaviour value reads: true when at least one was answered and none failed, false when one
 * failed, undefined when none has been answered.
 */
export function verificationStatus(def: SurveyDefinition, state: Pick<ResponseState, "answers" | "seed">): { asked: number; failed: string[]; verified: boolean | undefined } {
  let asked = 0; const failed: string[] = [];
  for (const q of def.questions) {
    const task = verificationTask(q, state.seed);
    if (!task) continue;
    const v = lookupAnswer(state.answers, q.id, null);
    if (v === undefined || v === null || v === "") continue;
    asked++;
    if (!gradeVerification(task, v)) failed.push(q.id);
  }
  return { asked, failed, verified: asked ? failed.length === 0 : undefined };
}
