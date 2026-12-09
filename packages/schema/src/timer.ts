import { z } from "zod";

/**
 * S4b (GA-05, IM-19) — A NATIVE TIMER ON ANY QUESTION AND ANY PAGE.
 *
 *   question.timer   or   flow page node .timer
 *
 *   limitSeconds   how long the page (or the question) is open; absent = no limit (only a minimum wait)
 *   show           "countdown" (a visible clock) | "hidden" (the clock runs, nothing is drawn)
 *   onTimeout      "advance" — the normal Next path; questions not yet answered are skipped (recorded
 *                              timed_out), an answered but invalid question still stops the page
 *                  "lock"    — the inputs are disabled, the respondent presses Next
 *                  "message" — a message is shown (`message`, else the localized default); nothing else changes
 *   warnAtSeconds  remaining seconds at which the countdown is announced (once, politely) and marked
 *   minSeconds     the minimum time on the page before Next is enabled (explained next to the button)
 *   message        the timeout message for onTimeout "message"
 *
 * One clock per page, kept by the Runner (not per renderer); a question timer counts from the page's arrival.
 * The clock keeps counting while the tab is hidden (wall clock — the research norm). Paradata is written to
 * embedded data as `TIMER_<REF>_ELAPSED` (seconds) and `TIMER_<REF>_TIMED_OUT` (0 | 1) — see engine `timers.ts`.
 * Optional and backward compatible: a survey without timers is unchanged; `gamified.timed` keeps its own clock.
 */
export const Timer = z.object({
  limitSeconds: z.number().min(1).max(3600).optional(),
  show: z.enum(["countdown", "hidden"]).default("countdown"),
  onTimeout: z.enum(["advance", "lock", "message"]).default("advance"),
  warnAtSeconds: z.number().min(1).max(3600).optional(),
  minSeconds: z.number().min(1).max(3600).optional(),
  message: z.string().max(500).optional(),
});
export type Timer = z.infer<typeof Timer>;
/** the wire / authoring form (defaults not yet applied) */
export type TimerInput = z.input<typeof Timer>;

/**
 * S4b (LO-07) — BEHAVIOUR CONDITION SOURCES: `{ kind: "behavior", ref }` in any Condition.
 *
 *   time_on_page  seconds on the current page (live; client-asserted on the server)
 *   elapsed       seconds since the interview started (live; client-asserted on the server)
 *   device        "mobile" | "tablet" | "desktop" — the runtime's device detection (replayed from the stored class)
 *   timed_out     a timer has run out: `scope` names one timer (question code or page id), absent = any so far
 */
/*
 * RESPONDENT VERIFICATION VALUES (2026-12-10) — what the survey's own checks know about this respondent WHILE the
 * interview runs, so a branch can act on it ("if the session looks automated, end"). All measured in the browser
 * (client-asserted on the server, like time_on_page), all the survey's own measures — not a third party's score:
 *
 *   human_score      0–1, 1 = nothing in the session so far gives reason to doubt a person is answering. From the
 *                    session's doubt (quality adaptiveChallenge `sessionDoubt`: pages faster than reading allows, no
 *                    pointer or key event, machine-speed typing, large pastes, time out of focus) and automation
 *                    the browser itself reports. At the very start of an interview there is little to go on.
 *   fraud_score      0–130, the same evidence on the scale a Qualtrics RelevantID fraud score uses (30 and up is
 *                    "likely fraudulent" there), plus 30 when this browser has already finished this survey
 *   duplicate        true when this browser has already finished this survey
 *   duplicate_score  100 when duplicate, else 0
 *   verified         true once every verification question shown so far was passed, false after one was failed,
 *                    empty when none has been shown
 *   channel          "live" | "test" | "preview"
 *   language         the language the interview is in ("en", "fr" …)
 */
export const BEHAVIOR_SOURCES = ["time_on_page", "elapsed", "device", "timed_out", "human_score", "fraud_score", "duplicate", "duplicate_score", "verified", "channel", "language"] as const;
export type BehaviorSource = typeof BEHAVIOR_SOURCES[number];
export const DEVICE_CLASSES = ["mobile", "tablet", "desktop"] as const;
export type DeviceClass = typeof DEVICE_CLASSES[number];
