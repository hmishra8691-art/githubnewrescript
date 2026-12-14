/**
 * OPERATIONS ALERTS BY E-MAIL (2026-12-13).
 *
 * Some failures are known only to the server's output: an audit row that could not be written is the first. The
 * hosting platform keeps that output for about a day and tells nobody. So the app tells one address itself, the one
 * in OPS_ALERT_EMAIL, through the mail it already sends. Unset = no alert (the line is still written to the output).
 *
 * At most one message per kind per hour per running instance. The limit lives in memory on purpose: the usual
 * reason an audit row cannot be written is that the database cannot be reached, and a limit kept in the database
 * would fail with it. The cost is that several instances can each send one in the same hour.
 */

export const OPS_ALERT_WINDOW_MS = 60 * 60_000;

export interface OpsAlertState {
  /** kind -> when the last message went, and how many were held back since */
  last: Map<string, { at: number; held: number }>;
}
export const newOpsAlertState = (): OpsAlertState => ({ last: new Map() });

/** Whether a message goes now. Counts the ones held back, so the next message can say how many it stands for. */
export function opsAlertDecision(state: OpsAlertState, kind: string, now: number): { send: boolean; heldSinceLast: number } {
  const prev = state.last.get(kind);
  if (prev && now - prev.at < OPS_ALERT_WINDOW_MS) {
    prev.held += 1;
    return { send: false, heldSinceLast: prev.held };
  }
  const held = prev?.held ?? 0;
  state.last.set(kind, { at: now, held: 0 });
  return { send: true, heldSinceLast: held };
}

/** The operations address, or null. One address, checked for shape; anything else is treated as unset. */
export function opsAlertAddress(env: Record<string, string | undefined>): string | null {
  const v = (env.OPS_ALERT_EMAIL ?? "").trim();
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v) ? v : null;
}

/** The message for an audit row that could not be written. Says what was lost and what to do; no personal data beyond the account id. */
export function auditFailureMail(f: { action: string; userId: string | null; surveyId: string | null; attempts: number; error: string; heldSinceLast: number; at: Date }): { subject: string; text: string } {
  const lines = [
    "An audit log row could not be written. The action it describes went ahead; the record of it is missing.",
    "",
    `Event:      ${f.action}`,
    `Account id: ${f.userId ?? "(none)"}`,
    `Project id: ${f.surveyId ?? "(none)"}`,
    `When:       ${f.at.toISOString()}`,
    `Attempts:   ${f.attempts}`,
    `Database:   ${f.error.slice(0, 300)}`,
    "",
    f.heldSinceLast > 0
      ? `${f.heldSinceLast} more failure${f.heldSinceLast === 1 ? " was" : "s were"} not mailed since the previous message (one message an hour).`
      : "Further failures in the next hour are not mailed; they are in the server's output.",
    "",
    "Where to look: the hosting platform's runtime logs, search for  [rescript:audit] NOT RECORDED",
    "Usual causes: the database could not be reached, or it refused the row.",
  ];
  return { subject: `Audit log: a row could not be written (${f.action})`, text: lines.join("\n") };
}
