"use client";
import React from "react";
import type { QRProps } from "../QuestionRenderer";
import { sortModeOf, isOwnPile, isUnnamedPile, ownPileName, ownPileValue, MAX_OWN_PILES, MAX_PILE_NAME } from "@rescript/engine";
import { registerVariantRenderer } from "./registry";
import { SafeImage, MediaEmbed } from "../Media";
import { useOptions, useRows, useChoice, activate, colsClass, metaText, dropTargetAt } from "./shared";
import { anchor } from "../authoring";

/**
 * Cards family.
 *
 *   richcards   Profile / Product / Statement Cards — the shared rich-card
 *               grid from the select family (see variants/singleSelect.tsx);
 *               this family only registers the variant, never a second copy.
 *   flipcards   Expandable / Flip Cards: a grid of cards whose front is a
 *               disclosure — open it for the description, price and badge,
 *               then select from the back. Stores one code (single_choice).
 *   cardsort    Sortable / Swipeable Cards: a deck of rows, swiped or tapped
 *               into labelled piles (the options). Stores `{ rowCode:
 *               optionCode }` — the same per-row model as a single-select
 *               matrix, so reporting sees ordinary VAR_<row> values.
 *
 * Per-option content: `meta.description`, `meta.price`, `meta.badge`,
 * `imageUrl` (or `meta.icon` when there is no image).
 */

/* -------------------------------------------------------------- Flip cards */
export function FlipCards(p: QRProps) {
  const options = useOptions(p);
  const { isSelected, pick } = useChoice(p, false, options);
  const [open, setOpen] = React.useState<string | null>(null);

  if (options.length === 0) return <div className="rs-error-msg">No options.</div>;

  // one card open at a time: opening a second closes the first, so the grid
  // never turns into a wall of flipped backs the respondent has to re-read
  const toggle = (code: string) => setOpen((cur) => (cur === code ? null : code));

  return (
    <div className={`rs-flipgrid ${colsClass(p, 3)}`} role="radiogroup">
      {options.map((o) => {
        const code = String(o.code);
        const sel = isSelected(o);
        const flipped = open === code;
        const desc = metaText(o, "description");
        const price = metaText(o, "price");
        const badge = metaText(o, "badge");
        const icon = metaText(o, "icon");
        const plain = o.label.replace(/<[^>]*>/g, "");
        return (
          <div key={code} className={`rs-flipcard ${flipped ? "flipped" : ""} ${sel ? "selected" : ""}`}
            data-code={code} {...anchor("option", code)} data-flipped={flipped ? "1" : undefined}>
            <div className="rs-flipcard-inner">
              {/* front: a disclosure — click or Enter opens the detail side */}
              <div className="rs-flipface front" role="button" tabIndex={flipped ? -1 : 0}
                aria-expanded={flipped} aria-label={`${plain} — show details`}
                data-testid={`flip-front-${code}`}
                onClick={() => toggle(code)} onKeyDown={activate(() => toggle(code))}>
                {badge && <span className="rs-badge rs-flip-badge">{badge}</span>}
                {o.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <SafeImage className="rs-flip-img" src={o.imageUrl} display={o.imageDisplay} alt={o.imageAlt ?? o.label.replace(/<[^>]*>/g, "")} draggable={false} />
                ) : (
                  <div className="rs-flip-icon" aria-hidden>{icon || "◻"}</div>
                )}
                <div className="rs-flip-title" dangerouslySetInnerHTML={{ __html: o.label }} />
                <div className="rs-flip-foot">
                  <span className={`rs-richcard-select ${sel ? "on" : ""}`}>{sel ? "Selected ✓" : "Details"}</span>
                </div>
              </div>
              {/* back: the detail, and the only place a choice is committed */}
              <div className="rs-flipface back" aria-hidden={!flipped}>
                <div className="rs-flip-title" dangerouslySetInnerHTML={{ __html: o.label }} />
                {desc
                  ? <div className="rs-flip-desc" dangerouslySetInnerHTML={{ __html: desc }} />
                  : <div className="rs-flip-desc rs-judge-hint">No further detail for this option.</div>}
                {(price || badge) && (
                  <div className="rs-flip-meta">
                    {price && <span className="rs-richcard-price">{price}</span>}
                    {badge && <span className="rs-badge">{badge}</span>}
                  </div>
                )}
                <div className="rs-flip-actions">
                  <button type="button" className={`rs-richcard-select ${sel ? "on" : ""}`}
                    role="radio" aria-checked={sel} data-code={code} {...anchor("option", code)} tabIndex={flipped ? 0 : -1}
                    data-testid={`flip-select-${code}`}
                    onClick={() => { pick(o); setOpen(null); }}>
                    {sel ? "Selected ✓" : "Select"}
                  </button>
                  <button type="button" className="rs-flip-back" tabIndex={flipped ? 0 : -1}
                    data-testid={`flip-back-${code}`}
                    onClick={() => setOpen(null)}>Back</button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------- Card sort */
/**
 * OPEN / HYBRID CARD SORT (engine cardSort.ts). The respondent makes the piles: every card starts in "Not sorted
 * yet"; a card is tapped to pick it up and a pile is tapped to put it down — the same two taps with a mouse, a
 * finger or the keyboard, so nothing depends on dragging. "+ New pile" makes a pile (and takes the card in hand
 * with it); each pile of the respondent's own has a name box. In a hybrid sort the researcher's piles are listed
 * first and cannot be renamed. A card in a pile is tapped to pick it up again.
 */
export function OpenCardSort(p: QRProps) {
  const rows = useRows(p);
  const mode = sortModeOf(p.q);
  const listed = useOptions(p);
  const fixed = mode === "hybrid" ? listed : [];
  const vals = (p.value ?? {}) as Record<string, unknown>;
  const ro = !!p.q.settings.readOnly;
  const [held, setHeld] = React.useState<string | null>(null);
  /* piles of the respondent's own that exist on screen — including empty ones, which the answer cannot carry */
  const [own, setOwn] = React.useState<{ id: number; value: string }[]>(() => [...new Set(Object.values(vals).filter(isOwnPile))].map((value, i) => ({ id: i + 1, value })));
  const nextId = React.useRef(own.length + 1);
  const cardsIn = (value: string) => rows.filter((r) => String(vals[String(r.code)] ?? "") === value);
  const loose = rows.filter((r) => vals[String(r.code)] === undefined || vals[String(r.code)] === "");

  const put = (value: string) => {
    if (ro || !held) return;
    p.onChange({ ...vals, [held]: value });
    setHeld(null);
  };
  const unsort = () => { if (ro || !held) return; const next = { ...vals }; delete next[held]; p.onChange(Object.keys(next).length ? next : undefined); setHeld(null); };
  const newPile = () => {
    if (ro || own.length >= MAX_OWN_PILES) return;
    const id = nextId.current++;
    const value = ownPileValue("", id);
    setOwn((o) => [...o, { id, value }]);
    if (held) { p.onChange({ ...vals, [held]: value }); setHeld(null); }
  };
  const rename = (id: number, name: string) => {
    const pile = own.find((o) => o.id === id); if (!pile) return;
    const value = ownPileValue(name, id);
    setOwn((o) => o.map((x) => (x.id === id ? { ...x, value } : x)));
    const next = Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v === pile.value ? value : v]));
    if (Object.keys(next).length) p.onChange(next);
  };
  const removePile = (id: number) => {
    const pile = own.find((o) => o.id === id); if (!pile) return;
    setOwn((o) => o.filter((x) => x.id !== id));
    const next = Object.fromEntries(Object.entries(vals).filter(([, v]) => v !== pile.value));
    p.onChange(Object.keys(next).length ? next : undefined);
  };
  const card = (r: (typeof rows)[number]) => {
    const code = String(r.code);
    return (
      <button key={code} type="button" className={`rs-osort-card ${held === code ? "held" : ""}`} data-testid="osort-card" data-row={code} aria-pressed={held === code} disabled={ro}
        onClick={() => setHeld(held === code ? null : code)} dangerouslySetInnerHTML={{ __html: r.label }} />
    );
  };
  const heldLabel = held ? (rows.find((r) => String(r.code) === held)?.label ?? "").replace(/<[^>]+>/g, "") : "";

  if (rows.length === 0) return <div className="rs-empty-hint" data-testid="cardsort-no-cards">This sort has no cards yet — add them in the question’s <strong>Rows</strong> section.</div>;
  return (
    <div className="rs-osort" data-testid="osort" data-mode={mode}>
      <div className="rs-osort-status" role="status" aria-live="polite" data-testid="osort-status">
        {held ? `Holding “${heldLabel}” — now choose a pile.` : loose.length ? `${loose.length} of ${rows.length} cards left to sort. Tap a card, then a pile.` : "All cards sorted. Tap a card to move it."}
      </div>
      <div className={`rs-osort-pile loose ${held && vals[held] !== undefined ? "target" : ""}`} data-testid="osort-loose"
        onClick={(e) => { if (held && vals[held] !== undefined && e.target === e.currentTarget) unsort(); }}>
        <div className="rs-osort-name">Not sorted yet</div>
        <div className="rs-osort-cards">{loose.map(card)}{!loose.length && <span className="rs-geo-note">Nothing left here.</span>}</div>
      </div>
      {fixed.map((o) => {
        const value = String(o.code);
        return (
          <div key={`f${value}`} className={`rs-osort-pile ${held ? "target" : ""}`} data-testid={`osort-pile-${value}`}>
            <button type="button" className="rs-osort-drop" data-testid={`osort-drop-${value}`} disabled={ro || !held} onClick={() => put(value)}>
              <span className="rs-osort-name" dangerouslySetInnerHTML={{ __html: o.label }} />
              {held && <span className="rs-osort-hint">Put it here</span>}
            </button>
            <div className="rs-osort-cards">{cardsIn(value).map(card)}</div>
          </div>
        );
      })}
      {own.map((pile, k) => (
        <div key={`o${pile.id}`} className={`rs-osort-pile own ${held ? "target" : ""}`} data-testid="osort-own">
          <div className="rs-osort-head">
            <input className="rs-input" type="text" maxLength={MAX_PILE_NAME} disabled={ro} data-testid="osort-name"
              aria-label={`Name of your pile ${k + 1}`} placeholder="Name this pile"
              value={isUnnamedPile(pile.value) ? "" : ownPileName(pile.value)} onChange={(e) => rename(pile.id, e.target.value)} />
            <button type="button" className="rs-btn-mini" data-testid="osort-drop-own" disabled={ro || !held} onClick={() => put(pile.value)}>{held ? "Put it here" : `${cardsIn(pile.value).length} card${cardsIn(pile.value).length === 1 ? "" : "s"}`}</button>
            <button type="button" className="rs-btn-mini" data-testid="osort-remove" disabled={ro} aria-label={`Remove your pile ${k + 1}; its cards go back to Not sorted yet`} onClick={() => removePile(pile.id)}>Remove</button>
          </div>
          <div className="rs-osort-cards">{cardsIn(pile.value).map(card)}</div>
        </div>
      ))}
      <button type="button" className="rs-osort-new" data-testid="osort-new" disabled={ro || own.length >= MAX_OWN_PILES} onClick={newPile}>
        + New pile{held ? ` for “${heldLabel}”` : ""}
      </button>
    </div>
  );
}

export function CardSort(p: QRProps) {
  /* an open or hybrid sort is a different task on a different screen; a closed sort is the swipe deck below */
  if (sortModeOf(p.q) !== "closed") return <OpenCardSort {...p} />;
  return <ClosedCardSort {...p} />;
}

function ClosedCardSort(p: QRProps) {
  const rows = useRows(p);
  const piles = useOptions(p).slice(0, 5);
  const vals = (p.value ?? {}) as Record<string, unknown>;
  const [drag, setDrag] = React.useState<{ x: number; active: boolean }>({ x: 0, active: false });
  const [openPile, setOpenPile] = React.useState<string | null>(null);
  const startX = React.useRef(0);

  if (rows.length === 0) {
    return (
      <div className="rs-empty-hint" data-testid="cardsort-no-cards">
        This deck has no cards yet — add them in the question’s <strong>Rows</strong>
        {" "}section. Each row is one card; the options are the piles.
      </div>
    );
  }
  if (piles.length < 2) {
    return <div className="rs-error-msg">A card sort needs at least two piles — add them in Options.</div>;
  }

  const remaining = rows.filter((r) => vals[String(r.code)] === undefined);
  const current = remaining[0];
  const done = rows.length - remaining.length;

  const assign = (rowCode: string, pile: string | number) => {
    if (p.q.settings.readOnly) return;
    p.onChange({ ...vals, [rowCode]: pile });
    setDrag({ x: 0, active: false });
  };
  const undo = () => {
    const sorted = rows.filter((r) => vals[String(r.code)] !== undefined);
    const lastCard = sorted[sorted.length - 1];
    if (!lastCard) return;
    const next = { ...vals };
    delete next[String(lastCard.code)];
    p.onChange(next);
  };
  const takeBack = (rowCode: string) => {
    const next = { ...vals };
    delete next[rowCode];
    p.onChange(next);
  };

  /**
   * Pointer swipe: left = first pile, right = second, threshold 80px. A card
   * released ON a pile goes there whatever the direction, so a three-, four-
   * or five-pile sort is still drag-able and not only tappable.
   */
  const leftPile = piles[0];
  const rightPile = piles[1];
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    startX.current = e.clientX;
    setDrag({ x: 0, active: true });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.active) return;
    setDrag({ x: e.clientX - startX.current, active: true });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag.active || !current) return;
    const dropped = dropTargetAt(e.clientX, e.clientY);
    const onPile = dropped == null ? undefined : piles.find((o) => String(o.code) === dropped);
    if (onPile) assign(String(current.code), onPile.code);
    else if (drag.x > 80) assign(String(current.code), rightPile.code);
    else if (drag.x < -80) assign(String(current.code), leftPile.code);
    else setDrag({ x: 0, active: false });
  };

  const tilt = Math.max(-14, Math.min(14, drag.x / 10));
  const verdict = drag.x > 40 ? rightPile : drag.x < -40 ? leftPile : null;
  const image = current ? metaText(current, "image") || metaText(current, "imageUrl") : "";
  const desc = current ? metaText(current, "description") : "";

  const cardsIn = (pileCode: string) =>
    rows.filter((r) => String(vals[String(r.code)]) === pileCode);

  return (
    <div className="rs-cardsort">
      <div className="rs-cardsort-head">
        <span data-testid="cardsort-position">
          {current ? `Card ${done + 1} of ${rows.length}` : `All ${rows.length} cards sorted ✓`}
        </span>
        {done > 0 && (
          <button type="button" className="rs-cardsort-undo" data-testid="cardsort-undo"
            onClick={undo}>↩ Undo</button>
        )}
      </div>

      <div className="rs-cardsort-stack">
        {remaining[1] && <div className="rs-cardsort-card behind" aria-hidden />}
        {current ? (
          <div className="rs-cardsort-card" data-row={String(current.code)} {...anchor("row", String(current.code))}
            data-testid="cardsort-card"
            style={{
              transform: `translateX(${drag.x}px) rotate(${tilt}deg)`,
              transition: drag.active ? "none" : "transform .18s ease",
              touchAction: "pan-y",
            }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            {image && (
              // eslint-disable-next-line @next/next/no-img-element
              <SafeImage src={image} alt="" draggable={false} />
            )}
            <div className="rs-cardsort-label" dangerouslySetInnerHTML={{ __html: current.label }} />
            {desc && <div className="rs-cardsort-desc" dangerouslySetInnerHTML={{ __html: desc }} />}
            {verdict && (
              <div className={`rs-cardsort-verdict ${drag.x > 0 ? "right" : "left"}`}>
                {verdict.label.replace(/<[^>]*>/g, "")}
              </div>
            )}
          </div>
        ) : (
          <div className="rs-cardsort-card empty" aria-hidden>Deck empty</div>
        )}
      </div>

      <div className="rs-cardsort-piles" role="group" aria-label="Piles">
        {piles.map((o, k) => {
          const pc = String(o.code);
          const held = cardsIn(pc);
          const expanded = openPile === pc || (!current && held.length > 0);
          return (
            <div key={pc} className={`rs-cardsort-pile ${expanded ? "open" : ""}`} data-drop={pc}>
              <button type="button" className="rs-cardsort-pilebtn"
                data-code={pc} {...anchor("option", pc)} data-testid={`cardsort-pile-${pc}`}
                disabled={!current}
                aria-label={`Put this card in ${o.label.replace(/<[^>]*>/g, "")}`}
                onClick={() => current && assign(String(current.code), o.code)}>
                {k === 0 && <span className="rs-cardsort-dir" aria-hidden>←</span>}
                <span dangerouslySetInnerHTML={{ __html: o.label }} />
                {k === 1 && <span className="rs-cardsort-dir" aria-hidden>→</span>}
              </button>
              <button type="button" className="rs-cardsort-count"
                data-testid={`cardsort-count-${pc}`}
                aria-expanded={expanded} aria-label={`${held.length} cards in ${o.label.replace(/<[^>]*>/g, "")} — show them`}
                onClick={() => setOpenPile(openPile === pc ? null : pc)}>
                {held.length}
              </button>
              {expanded && (
                <ul className="rs-cardsort-held" data-testid={`cardsort-held-${pc}`}>
                  {held.length === 0 && <li className="rs-judge-hint">empty</li>}
                  {held.map((r) => (
                    <li key={String(r.code)}>
                      <button type="button" data-row={String(r.code)} {...anchor("row", String(r.code))}
                        title="take this card back" onClick={() => takeBack(String(r.code))}>
                        <span dangerouslySetInnerHTML={{ __html: r.label }} /> ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

registerVariantRenderer("flipcards", FlipCards);
registerVariantRenderer("cardsort", CardSort);
