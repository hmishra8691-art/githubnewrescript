"use client";
import React from "react";
import type { ListFill } from "@rescript/schema";
import {
  addDestination, decideListFill, destinationSlots, explainRejection, itemCondition, listFillItemsAreRows, listFillOrder, listFillPlainSummary, listFillUsesOrder,
  missingItems, moveDestination, moveListFillItem, setItemCondition, stripHtmlText, visualKind, visualQuestions,
  type ListFillCounts, type ResponseState, type StepInput,
} from "@rescript/engine";
import { CountInput } from "./CountInput";
import { useStudio } from "./store";
import { conditionToText } from "./ConditionBuilder";
import { Grip, StepPicker, usePointerDrag } from "./visualBuilderKit";

/**
 * THE VISUAL BUILDER FOR A LIST FILL (2026-12-23): a picture of the SAME List Fill the Advanced editor edits.
 *
 *   the question it reads   ->   its items, in the order they are tried   ->   the questions that receive them
 *
 * Nothing is stored for the picture. It is drawn from the List Fill each time, and every action writes the
 * existing fields: `source`, each item's `priority`, `eligible` and `eligibleWhen`, `selection.count`,
 * `destinations` (engine `listFillVisual.ts`). Targets, maximums, the picking method and everything else stay
 * where they were, in the Advanced editor, and are not touched from here.
 *
 * The preview at the bottom is not a model of the engine: it calls the engine (`decideListFill`) for one
 * imagined respondent, with the real counters, so what it shows is what a respondent with those answers gets.
 */

type Drag = { kind: "question"; id: string } | { kind: "item"; code: string } | { kind: "dest"; at: number };
const ORDINAL = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const METHOD_WORDS: Record<string, string> = {
  lowest_priority: "reverse priority", first_selected: "the first one chosen", selection_order: "the respondent's own order", random: "random", weighted_random: "weighted random",
  least_filled: "least filled", balanced_random: "balanced to target", quota_aware_random: "most remaining capacity",
};

export function ListFillVisualBuilder({ lf, index, capCounts, balanceCounts, given, onOpenAdvanced }: {
  lf: ListFill; index: number; capCounts: ListFillCounts; balanceCounts: ListFillCounts;
  /** how many respondents each item has been given so far, by code */
  given: Record<string, number>;
  onOpenAdvanced: () => void;
}) {
  const s = useStudio();
  const def = s.def;
  const root = React.useRef<HTMLDivElement>(null);
  const setLf = (label: string, patch: (x: any) => void) => { s.labelNextEdit?.(label); s.update((d) => { patch(d.listFills[index]); }); };
  const [note, setNote] = React.useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = React.useState("");
  const [whenFor, setWhenFor] = React.useState<{ code: string; questionId: string } | null>(null);
  const [picked, setPicked] = React.useState<string[] | null>(null);
  const [answers, setAnswers] = React.useState<Record<string, string>>({});

  const byId = React.useMemo(() => new Map(def.questions.map((q) => [q.id, q] as const)), [def]);
  const conditionQuestions = React.useMemo(() => visualQuestions(def).usable, [def]);
  const sourceQ = lf.source.kind === "question" ? byId.get(lf.source.questionId) : undefined;
  const rowsAreItems = !!sourceQ && listFillItemsAreRows(sourceQ);
  const sourceItems: { code: string; label: string }[] = lf.source.kind === "question"
    ? ((rowsAreItems ? sourceQ?.rows : sourceQ?.options) ?? []).map((o) => ({ code: String(o.code), label: stripHtmlText(o.label) }))
    : lf.source.kind === "static" ? lf.source.items.map((i) => ({ code: String(i.code), label: i.label })) : [];
  const order = listFillOrder(lf, sourceItems);
  const missing = missingItems(lf, sourceItems);
  const inSource = new Set(sourceItems.map((i) => i.code));
  const { slots, reorderable } = destinationSlots(lf);
  const ordered = listFillUsesOrder(lf.selection.method);
  const hasTies = order.some((o) => o.tied);

  /* ---------------------------------------------------------------- actions */
  const setSource = (qid: string) => {
    const q = byId.get(qid);
    if (!q) return;
    const items = listFillItemsAreRows(q) ? q.rows ?? [] : q.options ?? [];
    if (!items.length) { setNote({ text: `${q.code} has no answers to make a list from. A list reads a question with options (or the rows of a grid).`, ok: false }); return; }
    if (lf.destinations.some((d) => d.questionId === qid)) { setNote({ text: `${q.code} receives an item from this list, so the list cannot also read from it.`, ok: false }); return; }
    setLf("list fill source", (x) => {
      x.source = { kind: "question", questionId: qid, take: x.source?.kind === "question" ? x.source.take : "selected" };
      /* a list with no items yet gets one row per answer: a row with no numbers behaves exactly like no row */
      if (!x.options.length) for (const o of items) x.options.push({ code: String(o.code), label: o.label, eligible: true });
    });
    setPicked(null);
    setNote({ text: `This list now reads ${q.code}.`, ok: true });
  };
  const addField = (qid: string) => {
    const r = addDestination(lf.destinations, qid, lf.source.kind === "question" ? lf.source.questionId : undefined);
    if (!r.ok) { setNote({ text: r.error, ok: false }); return; }
    setLf("list fill destination", (x) => { x.destinations = r.destinations; });
    setNote(null);
  };
  const moveItem = (code: string, before: string | null) => {
    setLf("reorder list items", (x) => { x.options = moveListFillItem(x.options, code, before); });
    setNote(hasTies ? { text: "Every item now has its own place. Items that shared a place were picked between at random; they are now tried in the order shown.", ok: true } : null);
  };
  const moveField = (from: number, before: number | null) => {
    const next = moveDestination(lf.destinations, from, before);
    if (!next) { setNote({ text: "These positions were set by hand in the Advanced editor; change them there.", ok: false }); return; }
    setLf("reorder list destinations", (x) => { x.destinations = next; });
  };
  const applyWhen = (code: string, questionId: string | null, input: StepInput | null) => {
    const r = setItemCondition(lf.options, def, code, questionId, input);
    if (!r.ok) { setNote({ text: r.error, ok: false }); return; }
    setLf("list item condition", (x) => { x.options = r.options; });
    setWhenFor(null); setNote(null);
  };

  const drag = usePointerDrag<Drag>({
    root,
    accepts: (p) => (p.kind === "question" ? "[data-drop]" : `[data-move-kind="${p.kind}"]`),
    halves: (p) => p.kind !== "question",
    onDrop: (p, drop) => {
      if (p.kind === "question") {
        const key = drop.el.dataset.drop ?? "";
        if (key === "source") setSource(p.id);
        else if (key === "fields") addField(p.id);
        else if (key.startsWith("when:")) {
          if (!conditionQuestions.some((q) => q.id === p.id)) { setNote({ text: `${byId.get(p.id)?.code} cannot be used for an “only when”: it needs one answer, or a set of options.`, ok: false }); return; }
          setNote(null); setWhenFor({ code: key.slice(5), questionId: p.id });
        }
        return;
      }
      if (p.kind === "item") {
        const onto = drop.el.dataset.moveKey ?? "";
        if (onto === p.code) return;
        const rest = order.map((o) => o.code).filter((c) => c !== p.code);
        const at = rest.indexOf(onto) + (drop.after ? 1 : 0);
        moveItem(p.code, rest[at] ?? null);
        return;
      }
      const onto = Number(drop.el.dataset.moveKey);
      if (onto === p.at) return;
      const rest = slots.map((_, i) => i).filter((i) => i !== p.at);
      const at = rest.indexOf(onto) + (drop.after ? 1 : 0);
      moveField(p.at, rest[at] ?? null);
    },
  });

  /* ---------------------------------------------------------------- the preview: the real engine, one imagined respondent */
  const sourceIsMulti = !!sourceQ && visualKind(sourceQ) === "multi";
  const canPick = lf.source.kind === "question" && !!sourceQ && !rowsAreItems && lf.source.take === "selected";
  const chosen = picked ?? sourceItems.map((i) => i.code).slice(0, sourceIsMulti ? undefined : 1);
  const usedInConditions = [...new Set(lf.options.map((o) => itemCondition(o, def)).flatMap((c) => (c.kind === "step" ? [c.step.questionId] : [])))].filter((id) => id !== sourceQ?.id);
  const preview = React.useMemo(() => {
    if (lf.source.kind === "question" && rowsAreItems) return null;
    const a: Record<string, unknown> = {};
    for (const [qid, v] of Object.entries(answers)) if (v !== "") a[qid] = visualKind(byId.get(qid)) === "multi" ? v.split("\u0001").filter(Boolean) : v;
    if (canPick && sourceQ) a[sourceQ.id] = sourceIsMulti ? chosen : chosen[0];
    const state: ResponseState = { surveyId: def.meta.id, surveyVersion: def.meta.version, sessionId: "preview", seed: 1, startedAt: "2026-01-01T00:00:00Z", status: "in_progress", answers: a as never, embedded: {}, calculated: {}, flags: [], stepIndex: 0 };
    try { return decideListFill({ def, listFill: lf, state, counts: capCounts, balanceCounts }); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, lf, capCounts, balanceCounts, JSON.stringify(chosen), JSON.stringify(answers), canPick, rowsAreItems]);

  const palette = def.questions.filter((q) => !search.trim() || `${q.code} ${stripHtmlText(q.text)}`.toLowerCase().includes(search.trim().toLowerCase()));
  const qName = (id: string) => { const q = byId.get(id); return q ? `${q.code} — ${stripHtmlText(q.text).slice(0, 48)}` : "a question that no longer exists"; };
  const whenQuestion = whenFor ? conditionQuestions.find((q) => q.id === whenFor.questionId) : undefined;

  return (
    <div className={`qv lv ${drag.dragging ? `qv-dragging qv-dragging-${drag.dragging.kind}` : ""}`} data-testid={`lf-visual-${lf.id}`} ref={root}>
      <aside className="qv-panel" data-testid="lv-questions">
        <div className="flabel">Questions</div>
        <input className="input" placeholder="Search questions" aria-label="Search questions" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="qv-qlist">
          {palette.map((q) => {
            const hasItems = (listFillItemsAreRows(q) ? q.rows?.length : q.options?.length) ? true : false;
            return (
              <div key={q.id} className="qv-qitem" data-testid="lv-question" data-question={q.code} {...drag.handle({ kind: "question", id: q.id }, `${q.code} ${stripHtmlText(q.text)}`.slice(0, 60))}>
                <div className="qv-qtop"><Grip label={`Drag ${q.code}`} /><strong>{q.code}</strong></div>
                <div className="qv-qtext">{stripHtmlText(q.text)}</div>
                <div className="qv-qacts">
                  <button className="btn small" data-testid="lv-use-source" disabled={!hasItems} title={hasItems ? "Read this question's answers" : "This question has no answers to make a list from"} onClick={() => setSource(q.id)}>Read from</button>
                  <button className="btn small" data-testid="lv-use-field" onClick={() => addField(q.id)}>Fill</button>
                </div>
              </div>
            );
          })}
          {!palette.length && <div className="muted" style={{ fontSize: 12.5 }}>No question matches.</div>}
        </div>
      </aside>

      <section className="qv-work">
        {note && <div className={`chip ${note.ok ? "on" : "warn"} qd-note`} data-testid="lv-note" role="status">{note.text}</div>}

        <div className="lv-flow">
          {/* ------------------------------------------------ 1. the source */}
          <div className="lv-col" data-testid="lv-source">
            <h4>1 · Reads from</h4>
            <div data-drop="source" className="lv-dropzone" data-testid="lv-drop-source">
              {lf.source.kind === "question" && sourceQ ? (
                <>
                  <span className="lv-name">{sourceQ.code}</span>
                  <span className="lv-sub">{stripHtmlText(sourceQ.text)}</span>
                  <span className="lv-sub">{sourceItems.length} {rowsAreItems ? "rows" : "answers"}</span>
                </>
              ) : lf.source.kind === "static" && !lf.source.items.length ? (
                <span>Drop a question here, or press <strong>Read from</strong> on one. Its answers become the items of this list.</span>
              ) : (
                <span>This list reads from {lf.source.kind === "static" ? "a fixed list of its own" : lf.source.kind === "listFill" ? "another List Fill" : `a ${lf.source.kind}`}, set in the Advanced editor. Drop a question here to read from a question instead.</span>
              )}
            </div>
            {lf.source.kind === "question" && (
              <label className="qv-radio">uses
                <select className="select" style={{ width: 190 }} data-testid="lv-take" value={lf.source.take} onChange={(e) => setLf("list fill source", (x) => { x.source.take = e.target.value; })}>
                  <option value="selected">the answers they chose</option>
                  <option value="displayed">the answers they were shown</option>
                  <option value="all">every answer</option>
                </select>
              </label>
            )}
          </div>
          <div className="lv-arrow" aria-hidden>→</div>

          {/* ------------------------------------------------ 2. the items, in order */}
          <div className="lv-col" data-testid="lv-items">
            <h4>2 · Items, in the order they are tried</h4>
            <div className="lv-sub">
              {lf.selection.count.kind === "fixed" ? (
                <label className="qv-radio">Give each respondent
                  <CountInput width={64} allowEmpty={false} min={0} value={lf.selection.count.n} data-testid="lv-count" onChange={(v) => setLf("list fill count", (x) => { x.selection.count.n = v ?? 1; })} />
                  item{lf.selection.count.n === 1 ? "" : "s"}, from the top.</label>
              ) : lf.selection.count.kind === "all" ? "Every allowed item is given." : "How many items are given is worked out by a rule set in the Advanced editor."}
            </div>
            {!ordered && (
              <div className="chip warn qd-note" data-testid="lv-unordered">
                This list picks by {METHOD_WORDS[lf.selection.method] ?? lf.selection.method.replace(/_/g, " ")}, so the order below is not what decides.{" "}
                <button className="btn small" data-testid="lv-use-order" onClick={() => setLf("list fill method", (x) => { x.selection.method = "priority_quota"; })}>Pick in the order below</button>
              </div>
            )}
            {ordered && hasTies && <div className="lv-sub" data-testid="lv-ties">Items marked “shares a place” are picked between by the rule set in the Advanced editor (random unless changed). Moving any item gives every item its own place.</div>}

            {order.map((item, i) => {
              const option = lf.options[item.index];
              const cond = itemCondition(option, def);
              return (
                <div key={item.code} className={`lv-item ${item.eligible ? "" : "off"}`} data-testid="lv-item" data-code={item.code} data-move-kind="item" data-move-key={item.code}>
                  <div className="lv-item-top" {...(order.length > 1 ? drag.handle({ kind: "item", code: item.code }, item.label) : {})}>
                    {order.length > 1 && <Grip label={`Drag to move ${item.label}`} />}
                    <span className="lv-rank" title={item.unranked ? "No place set: tried after every item that has one" : `Tried ${ORDINAL(i + 1)}`}>{i + 1}</span>
                    <span className="lv-name">{item.label}</span>
                    {item.tied && <span className="chip qv-tag" data-testid="lv-tied">shares a place</span>}
                    {!inSource.has(item.code) && sourceItems.length > 0 && <span className="chip warn qv-tag" data-testid="lv-stray">not an answer of {sourceQ?.code ?? "the source"}</span>}
                    <span className="grow" />
                    <span className="lv-sub" data-testid="lv-given">given {given[item.code] ?? 0}{option.maximum != null ? ` of at most ${option.maximum}` : ""}</span>
                    {order.length > 1 && (
                      <span className="qv-move">
                        <button className="btn small" data-testid="lv-up" aria-label={`Move ${item.label} up`} disabled={i === 0} onClick={() => moveItem(item.code, order[i - 1].code)}>↑</button>
                        <button className="btn small" data-testid="lv-down" aria-label={`Move ${item.label} down`} disabled={i === order.length - 1} onClick={() => moveItem(item.code, order[i + 2]?.code ?? null)}>↓</button>
                      </span>
                    )}
                    {!inSource.has(item.code) && sourceItems.length > 0 && <button className="btn small danger" aria-label={`Remove ${item.label}`} title="Remove this item from the list" onClick={() => setLf("remove list item", (x) => { x.options.splice(item.index, 1); })}>×</button>}
                  </div>
                  <div className="lv-when" data-drop={`when:${item.code}`}>
                    <label className="qv-radio"><input type="checkbox" data-testid="lv-allowed" checked={item.eligible} onChange={(e) => setLf("list item allowed", (x) => { x.options[item.index].eligible = e.target.checked; })} /> can be given</label>
                    {cond.kind === "step" && <><span data-testid="lv-when-text">only when <strong>{cond.text}</strong></span>
                      <button className="btn small" data-testid="lv-when-change" onClick={() => setWhenFor({ code: item.code, questionId: cond.step.questionId })}>change</button>
                      <button className="btn small" data-testid="lv-when-clear" aria-label={`Remove the condition on ${item.label}`} onClick={() => applyWhen(item.code, null, null)}>× condition</button></>}
                    {cond.kind === "advanced" && <><span data-testid="lv-when-advanced">only when {conditionToText(option.eligibleWhen, def)}</span>
                      <button className="btn small" onClick={onOpenAdvanced}>Edit in Advanced</button></>}
                    {cond.kind === "none" && (
                      <select className="select qv-nest" style={{ width: 150 }} data-testid="lv-when-add" aria-label={`Give ${item.label} only when…`} value=""
                        onChange={(e) => { if (e.target.value) { setNote(null); setWhenFor({ code: item.code, questionId: e.target.value }); } }}>
                        <option value="">+ only when…</option>
                        {conditionQuestions.filter((q) => q.id !== sourceQ?.id).map((q) => <option key={q.id} value={q.id}>{q.code} — {q.text.slice(0, 44)}</option>)}
                      </select>
                    )}
                  </div>
                  {whenFor?.code === item.code && whenQuestion && (
                    <StepPicker key={`${item.code}:${whenQuestion.id}`} question={whenQuestion} single title={`Give ${item.label} only when ${whenQuestion.code}…`}
                      current={cond.kind === "step" && cond.step.questionId === whenQuestion.id ? cond.step : undefined}
                      applyLabel={() => "Set condition"} onCancel={() => setWhenFor(null)} onApply={(inputs) => applyWhen(item.code, whenQuestion.id, inputs[0] ?? null)} />
                  )}
                </div>
              );
            })}
            {!order.length && <div className="qv-empty" data-testid="lv-no-items">{sourceItems.length ? "No items yet." : "Choose what this list reads from first."}</div>}
            {missing.length > 0 && (
              <button className="btn small" data-testid="lv-add-missing" onClick={() => setLf("add list items", (x) => { for (const m of missingItems(x, sourceItems)) x.options.push(m); })}>
                + add the {missing.length} answer{missing.length === 1 ? "" : "s"} of {sourceQ?.code ?? "the source"} not in this list yet
              </button>
            )}
            <div className="lv-sub">Targets, maximums and the rest of the picking rules are in the <button className="btn small" data-testid="lv-open-advanced" onClick={onOpenAdvanced}>Advanced editor</button></div>
          </div>
          <div className="lv-arrow" aria-hidden>→</div>

          {/* ------------------------------------------------ 3. the fields that receive them */}
          <div className="lv-col" data-testid="lv-fields">
            <h4>3 · Fills these questions</h4>
            {!reorderable && <div className="lv-sub" data-testid="lv-positions-by-hand">The positions below were set by hand in the Advanced editor (two fields can share an item). They are shown as set; change them there.</div>}
            {slots.map((slot, i) => (
              <div key={`${slot.index}:${slot.questionId}`} className="lv-item" data-testid="lv-field" data-question={byId.get(slot.questionId)?.code ?? ""} data-move-kind="dest" data-move-key={i}>
                <div className="lv-item-top" {...(reorderable && slots.length > 1 ? drag.handle({ kind: "dest", at: i }, qName(slot.questionId)) : {})}>
                  {reorderable && slots.length > 1 && <Grip label={`Drag to move ${qName(slot.questionId)}`} />}
                  <span className="lv-rank">{slot.slot}</span>
                  <span className="lv-name">{qName(slot.questionId)}</span>
                  <span className="grow" />
                  {reorderable && slots.length > 1 && (
                    <span className="qv-move">
                      <button className="btn small" data-testid="lv-field-up" aria-label="Move up" disabled={i === 0} onClick={() => moveField(i, i - 1)}>↑</button>
                      <button className="btn small" data-testid="lv-field-down" aria-label="Move down" disabled={i === slots.length - 1} onClick={() => moveField(i, i + 2 < slots.length ? i + 2 : null)}>↓</button>
                    </span>
                  )}
                  <button className="btn small danger" data-testid="lv-field-remove" aria-label={`Stop filling ${qName(slot.questionId)}`} onClick={() => setLf("remove list destination", (x) => { x.destinations.splice(slot.index, 1); })}>×</button>
                </div>
                <div className="lv-sub">receives the {ORDINAL(slot.slot)} item {slot.write === "piping_only" ? "for piping only (the question stays unanswered)" : "as its answer"}</div>
              </div>
            ))}
            <div data-drop="fields" className="lv-dropzone" data-testid="lv-drop-fields">
              <span>Drop a question here to fill it with the {ORDINAL(Math.max(0, ...slots.map((x) => x.slot)) + 1)} item.</span>
              <select className="select" data-testid="lv-add-field" aria-label="Add a question to fill" value="" onChange={(e) => { if (e.target.value) addField(e.target.value); }}>
                <option value="">+ fill a question…</option>
                {def.questions.filter((q) => q.id !== sourceQ?.id && !lf.destinations.some((d) => d.questionId === q.id)).map((q) => <option key={q.id} value={q.id}>{qName(q.id)}</option>)}
              </select>
            </div>
            {!slots.length && <div className="lv-sub">With no question to fill, the items are still kept in the list&apos;s own variables for piping.</div>}
          </div>
        </div>

        {/* ------------------------------------------------ what it does, and one respondent tried */}
        <div className="lv-preview" data-testid="lv-preview">
          <div className="flabel">What this list does</div>
          <div data-testid="lv-summary">{listFillPlainSummary(def, lf as never).map((line, k) => <p key={k} style={{ margin: "0 0 4px" }}>{line}</p>)}</div>
          <div className="flabel">Try one respondent</div>
          {lf.source.kind === "question" && rowsAreItems ? (
            <div className="muted">This list reads the rows of a grid. Try it in the Advanced editor (More options → Try it out), where a grid answer can be entered.</div>
          ) : (
            <>
              {canPick && (
                <div className="qv-picker-opts" data-testid="lv-try-source">
                  <span className="lv-sub">At {sourceQ!.code} they chose:</span>
                  {sourceItems.map((o) => (
                    <label key={o.code} className={`chip qs-chip-check ${chosen.includes(o.code) ? "on" : ""}`}>
                      <input type={sourceIsMulti ? "checkbox" : "radio"} name={`lv-try-${lf.id}`} data-testid={`lv-try-${o.code}`} checked={chosen.includes(o.code)}
                        onChange={(e) => setPicked(sourceIsMulti ? (e.target.checked ? [...chosen, o.code] : chosen.filter((c) => c !== o.code)) : [o.code])} /> {o.label}
                    </label>
                  ))}
                </div>
              )}
              {usedInConditions.map((qid) => {
                const q = conditionQuestions.find((x) => x.id === qid);
                if (!q) return null;
                return (
                  <label key={qid} className="qv-radio" data-testid="lv-try-answer">and at {q.code} answered
                    {q.kind === "single" || q.kind === "multi" ? (
                      <select className="select" style={{ width: 170 }} data-testid={`lv-try-answer-${q.code}`} value={answers[qid] ?? ""} onChange={(e) => setAnswers((a) => ({ ...a, [qid]: e.target.value }))}>
                        <option value="">(not answered)</option>
                        {q.options.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
                      </select>
                    ) : (
                      <input className="input" style={{ width: 150 }} type={q.kind === "number" ? "number" : q.kind === "date" ? "date" : "text"} data-testid={`lv-try-answer-${q.code}`} value={answers[qid] ?? ""} onChange={(e) => setAnswers((a) => ({ ...a, [qid]: e.target.value }))} />
                    )}
                  </label>
                );
              })}
              {preview && (
                <div className="lv-result" data-testid="lv-result">
                  {preview.items.length === 0 && <div className="lv-result-row" data-testid="lv-result-none"><strong>Nothing is given.</strong> <span className="muted">{preview.trace.reason}</span></div>}
                  {preview.items.map((it) => {
                    const dests = slots.filter((d) => d.slot === it.position);
                    return (
                      <div key={it.code} className="lv-result-row" data-testid="lv-result-row" data-position={it.position} data-code={it.code}>
                        <span className="lv-rank">{it.position}</span><strong>{stripHtmlText(it.label)}</strong>
                        <span className="muted">{dests.length ? `→ ${dests.map((d) => byId.get(d.questionId)?.code ?? "?").join(", ")}` : "→ kept for piping (no question fills this place)"}</span>
                      </div>
                    );
                  })}
                  {preview.trace.options.filter((o) => o.position == null).map((o) => (
                    <div key={o.code} className="lv-result-row muted" data-testid="lv-result-skipped" data-code={o.code}><span>not {order.find((x) => x.code === o.code)?.label ?? o.code}:</span><span>{explainRejection(o)}</span></div>
                  ))}
                  {!listFillUsesOrder(lf.selection.method) && <div className="muted">This is one example. With this picking method another respondent with the same answers can be given different items.</div>}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
