import type { Question } from "@rescript/schema";

/**
 * OPEN AND HYBRID CARD SORTS (December 2026 audit, P1).
 *
 * A closed sort puts cards into the researcher's piles. An OPEN sort lets the respondent make and name the piles;
 * a HYBRID sort offers the researcher's piles and lets the respondent add their own. All three store the same
 * thing — for each card, the pile it went to — so the similarity matrix and the dendrogram need nothing new:
 *
 *   { apples: "1", kale: "own:Green things", crisps: "own:Green things" }
 *
 * A pile the researcher defined is its option code. A pile the respondent made is `own:` followed by the name
 * they gave it, so the data file reads as what was done. A pile not yet named is `own:#<n>`; it cannot be
 * submitted that way (validate.ts).
 *
 * Different respondents name the same idea differently ("Fruit", "fruits", "FRUIT."). `normalisePileName` folds
 * the obvious variants together; the analysis reports the categories by that folded name and shows the spellings
 * it merged.
 */

export type SortMode = "closed" | "open" | "hybrid";
export const OWN_PILE = "own:";
export const MAX_OWN_PILES = 15;
export const MAX_PILE_NAME = 60;

export const sortModeOf = (q: Pick<Question, "settings">): SortMode => { const v = (q.settings as { sortMode?: unknown }).sortMode; return v === "open" || v === "hybrid" ? v : "closed"; };
export const isOwnPile = (value: unknown): value is string => typeof value === "string" && value.startsWith(OWN_PILE);
export const isUnnamedPile = (value: unknown): boolean => isOwnPile(value) && /^own:(#\d+)?\s*$/.test(value);
export const ownPileName = (value: string): string => value.slice(OWN_PILE.length).trim();
export const ownPileValue = (name: string, fallbackIndex: number): string => { const n = name.replace(/\s+/g, " ").trim().slice(0, MAX_PILE_NAME); return `${OWN_PILE}${n || `#${fallbackIndex}`}`; };

/** "Fruits." / " FRUIT " / "fruit" → "fruit": case, accents, punctuation and a plain plural s folded away */
export function normalisePileName(name: string): string {
  let s = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  s = s.split(" ").map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)).join(" ");
  return s;
}

/** what a stored placement means: which pile, whose it is, and what to call it */
export function placementOf(q: Pick<Question, "options">, value: unknown): { key: string; label: string; own: boolean } | null {
  if (value == null || value === "") return null;
  if (isOwnPile(value)) {
    if (isUnnamedPile(value)) return { key: value, label: "(unnamed pile)", own: true };
    const name = ownPileName(value);
    return { key: `${OWN_PILE}${normalisePileName(name)}`, label: name, own: true };
  }
  const o = (q.options ?? []).find((x) => String(x.code) === String(value));
  return o ? { key: String(o.code), label: String(o.label ?? "").replace(/<[^>]+>/g, "").trim() || String(o.code), own: false } : null;
}

/** what stops an open or hybrid sort from being submitted, in the respondent's words; [] when it can be */
export function sortProblems(q: Pick<Question, "settings" | "options" | "rows">, value: unknown): string[] {
  const mode = sortModeOf(q);
  if (mode === "closed" || !value || typeof value !== "object" || Array.isArray(value)) return [];
  const v = value as Record<string, unknown>;
  const out: string[] = [];
  const used = Object.values(v).filter((x) => x != null && x !== "");
  if (used.some(isUnnamedPile)) out.push("Please give each of your piles a name.");
  if (used.some((x) => !isOwnPile(x) && (mode === "open" || !(q.options ?? []).some((o) => String(o.code) === String(x))))) out.push("One of the cards is in a pile that does not exist. Please place it again.");
  if (new Set(used.filter(isOwnPile)).size > MAX_OWN_PILES) out.push(`Please use at most ${MAX_OWN_PILES} piles of your own.`);
  return out;
}
