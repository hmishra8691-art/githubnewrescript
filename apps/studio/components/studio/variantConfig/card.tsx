"use client";
import { markupToText } from "@rescript/engine";
import { sortModeOf } from "@rescript/engine";
import { registerVariantSettings, registerOptionMetaFields, DESC, PRICE, BADGE } from "./registry";

/**
 * Studio authoring for the cards family.
 *
 * Flip cards draw a description, a price and a badge on the back, so those
 * per-option fields are exposed for the `flipcards` renderer (an icon stands
 * in when an option has no image).
 *
 * A card sort's piles ARE its options; the deck's cards are its rows. The
 * renderer swipes to the first two piles and shows at most five, so the
 * editor says so rather than letting a ten-pile sort silently lose piles.
 */

registerOptionMetaFields("flipcards", [
  DESC, PRICE, BADGE,
  { key: "icon", label: "icon", placeholder: "emoji (no image)", width: 90 },
]);

registerVariantSettings("cardsort", ({ q, patchSettings }) => {
  const piles = q.options.length;
  const mode = sortModeOf(q);
  const modeSelect = (
    <label className="f" style={{ maxWidth: 420 }}><span>Who makes the piles</span>
      <select className="select" value={mode} data-testid="cardsort-mode" onChange={(e) => patchSettings({ sortMode: e.target.value === "closed" ? undefined : e.target.value } as never)}>
        <option value="closed">Closed sort — your piles (the Options)</option>
        <option value="open">Open sort — the respondent makes and names the piles</option>
        <option value="hybrid">Hybrid sort — your piles, and the respondent may add their own</option>
      </select></label>
  );
  if (mode !== "closed") {
    return (
      <>
        {modeSelect}
        <div className="chip" data-testid="cardsort-open-note" style={{ display: "block", whiteSpace: "normal" }}>
          {mode === "open" ? "The Options are not used: respondents create the piles and name them." : `Your ${piles} pile${piles === 1 ? "" : "s"} are offered first; respondents can add up to 15 of their own.`}
          {" "}Each card is stored with the pile it went to — your pile's code, or <code>own:</code> and the name the respondent gave. The Card sort analysis groups the names respondents used and shows which cards go together.
        </div>
        {q.rows.length === 0 && <div className="chip warn" data-testid="cardsort-no-rows" style={{ marginLeft: 6 }}>The sort has no cards — add them in <strong>Rows</strong> above.</div>}
      </>
    );
  }
  return (
    <>
      {modeSelect}
      <div className={`chip ${piles < 2 || piles > 5 ? "warn" : ""}`} data-testid="cardsort-piles">
        {piles < 2
          ? `A card sort needs at least two piles — this one has ${piles}. Add them in Options.`
          : piles > 5
            ? `${piles} piles configured; only the first five are shown. Two to five works on a phone.`
            : `${piles} piles, ${q.rows.length} card${q.rows.length === 1 ? "" : "s"} in the deck.`}
      </div>
      <div className="chip" data-testid="cardsort-swipe-note" style={{ marginLeft: 6 }}>
        Swipe left → “{q.options[0] ? markupToText(q.options[0].label) : "—"}”, right → “
        {q.options[1] ? markupToText(q.options[1].label) : "—"}”. A card can also be dragged onto any
        pile, or the pile tapped.
      </div>
      {q.rows.length === 0 && (
        <div className="chip warn" data-testid="cardsort-no-rows" style={{ marginLeft: 6 }}>
          The deck is empty — add the cards in <strong>Rows</strong> above.
        </div>
      )}
    </>
  );
});
