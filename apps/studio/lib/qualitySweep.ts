/**
 * THE QUALITY SWEEP'S CHOICE OF ROWS (2026-12-13).
 *
 * The sweep read the 100 oldest unassessed responses WITH their answers on every run. Production's log showed what
 * that meant: every five minutes it read the same 99 full rows of surveys whose quality checks are switched off,
 * assessed none of them, and took 4 to 6 seconds doing it. Two faults in one: the answers of rows it would never
 * assess were downloaded 288 times a day, and once 100 such rows exist they fill the window, so a row that does need
 * assessing is never reached.
 *
 * So the sweep now reads a light head of each candidate first (ids and which definition it ran, no answers), decides
 * here which of them it will assess, and only then reads those rows in full.
 */

export interface SweepHead {
  id: string | number;
  survey_id: string;
  version_id: string | null;
  is_test: boolean | null;
}

/** how many heads a run looks at, and how many full rows it then assesses at most */
export const SWEEP_HEADS = 1000;
export const SWEEP_ROWS = 100;

/** One definition per survey, version and mode: the key the sweep resolves and caches by. */
export function sweepKey(h: Pick<SweepHead, "survey_id" | "version_id" | "is_test">): string {
  return `${h.survey_id}:${h.version_id}:${h.is_test ? 1 : 0}`;
}

export type SweepVerdict = "assess" | "off" | "no_definition";

export interface SweepPlan {
  /** the rows to read in full and assess, oldest first, at most `limit` */
  assess: SweepHead[];
  off: number;
  noDefinition: number;
  /** rows that would be assessed but did not fit this run */
  waiting: number;
}

/**
 * Splits the heads (already oldest first) by what their definition says. `verdictOf` answers for a key the caller
 * has resolved; a key it could not resolve counts as no definition, never as "assess".
 */
export function planSweep(heads: readonly SweepHead[], verdictOf: (key: string) => SweepVerdict | undefined, limit = SWEEP_ROWS): SweepPlan {
  const plan: SweepPlan = { assess: [], off: 0, noDefinition: 0, waiting: 0 };
  for (const h of heads) {
    const v = h.version_id ? verdictOf(sweepKey(h)) ?? "no_definition" : "no_definition";
    if (v === "off") plan.off++;
    else if (v === "no_definition") plan.noDefinition++;
    else if (plan.assess.length < limit) plan.assess.push(h);
    else plan.waiting++;
  }
  return plan;
}
