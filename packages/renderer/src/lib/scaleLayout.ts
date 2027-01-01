/**
 * DOES A SCALE FIT ON ONE LINE? (2027-01-01)
 *
 * A numbered scale — a Likelihood Scale, an NPS — was one wrapping row of buttons with its two end labels on a row
 * underneath. On a phone eleven buttons do not fit in one line, so the row wrapped: 0–4 on the first line, 5–9 on
 * the second, 10 alone on a third, and "Not at all likely … Extremely likely" under whichever line came last. The
 * labels then named nothing — "Not at all likely" sat under 10 — and a label on a middle point pushed its
 * neighbours out of line.
 *
 * A scale is therefore drawn ONE of two ways and never in between:
 *
 *   horizontal  every point on one line, end labels under the two ends (what a desktop always showed)
 *   vertical    one point per row, each with its own label beside it, in the configured order
 *
 * and which one is decided by measuring: the width the points need on one line against the width they have. Not
 * by a breakpoint — a five-point scale fits a phone and an eleven-point scale with labelled points does not fit a
 * narrow column on a desktop — and not by the device.
 */

/** the decision, on numbers alone */
export function scaleFits(neededPx: number, availablePx: number): boolean {
  if (!(availablePx > 0) || !(neededPx > 0)) return true;   // not measured yet: keep the horizontal default
  return neededPx <= availablePx + 0.5;
}

/**
 * The label a point shows in the vertical layout: its own if it has one, else the end label if it is an end.
 * A point in between with no label of its own shows its number alone — nothing is invented for it.
 */
export function scalePointText(
  n: number, range: { min: number; max: number },
  labels: { left?: string | null; right?: string | null; points?: Record<string, string | undefined> | null },
): string {
  const own = labels.points?.[String(n)]?.trim();
  if (own) return own;
  if (n === range.min) return (labels.left ?? "").trim();
  if (n === range.max) return (labels.right ?? "").trim();
  return "";
}
