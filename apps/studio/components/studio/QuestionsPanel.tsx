"use client";
import { OptionalCondition } from "./ConditionBuilder";
import { optionMetaFields, VariantSettings, type MetaField } from "./variantConfig";
import { CountInput } from "./CountInput";
import React from "react";
import type { Question, Option, QuestionColumn, ResponseType, QuestionVariantDef, SurveyDefinition } from "@rescript/schema";
import { questionTypeRegistry, variantRegistry, resolveVariant } from "@rescript/schema";
import { BalanceSettings } from "./FlowNodeEditors";
import { honoursColumns, drawsOptionImages, honoursOrientation, readsCellColumns, offersOptionSearch } from "@rescript/renderer";
import { VariantPickerModal, VariantSwitcher, createFromVariant } from "./VariantPicker";
import { applyPasteNotes } from "./pasteNotes";
import { InlineRichText, RichTextEditor } from "./RichTextEditor";
import { DefaultValueBox } from "./DefaultValueBox";
import { autoNextKind, isConsentQuestion, holdsData, DATA_PROTECTION_NOTICE, markupToText } from "@rescript/engine";

/** Put the caret at the end of a label field — an input or a contentEditable line. */
function focusLabel(el: HTMLElement | null | undefined) {
  if (!el) return;
  el.focus();
  if (el instanceof HTMLInputElement) { el.select(); return; }
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}
import { OptionLogicEditor } from "./OptionLogicEditor";
import { OptionPreview } from "./OptionPreview";
import { usePreviewBlock } from "./PreviewBlock";
import { MediaUrlInput } from "./MediaUrlInput";
import { MediaListEditor } from "./MediaListEditor";
import { MediaDisplayControls, type DisplayKind } from "./MediaDisplayControls";

/** image / video / audio — what the sizing controls should offer for a URL */
function mediaKindOf(url: string | undefined): DisplayKind {
  const m = resolveMediaUrl(url);
  if (m.kind === "video") return m.mimeType?.startsWith("audio/") ? "audio" : "video";
  return "image";
}
import { AttentionCheckEditor } from "./AttentionCheckEditor";
import { DeleteQuestionDialog } from "./DeleteQuestionDialog";
import { Icon } from "../ui/Icon";
import { useCanvas } from "../canvas/CanvasContext";
import { LiveView } from "../canvas/LiveView";
import { VariableNameInput } from "./VariableNameInput";

/**
 * BLOCK COMMANDS — one identifier per action, on the button that performs it.
 *
 * The five block actions were already five separate closures calling five
 * different mutations; there was no shared callback and no string-dispatch to
 * collide in. What there was no way to do was TELL THEM APART from outside:
 * "+ Add block" appeared twice with one `data-testid` between the two,
 * "split block" and "⤵" both split but only one was addressable, and
 * "📋 paste a list" — which belongs to the option list, not to blocks — sits
 * a few pixels from "+ option" and is instantiated once per matrix column, so
 * an unscoped `[data-testid="toggle-paste"]` hits whichever mounted first.
 *
 * A stable `data-command` on each control means a test, a keyboard map or a
 * future integration names the action it wants rather than a position or a
 * label, and a regression that swaps two handlers becomes a failing assertion
 * instead of a bug report six weeks later.
 *
 * PASTE IS DELIBERATELY IN THIS LIST even though it is not a block action, so
 * that "paste is not a block command" is written down somewhere a reader will
 * find it.
 */
export const BLOCK_COMMANDS = {
  ADD_BLOCK: "add-block",
  SPLIT_BLOCK: "split-block",
  SPLIT_BLOCK_AT_BREAK: "split-block-at-break",
  DUPLICATE_BLOCK: "duplicate-block",
  DELETE_BLOCK: "delete-block",
  MERGE_BLOCK_UP: "merge-block-up",
  ADD_PAGE_BREAK: "add-page-break",
  REMOVE_PAGE_BREAK: "remove-page-break",
  /** the option list's paste box — NOT a block action, and never was */
  PASTE_OPTIONS: "paste-options",
} as const;

/** Variants whose stimulus IS `settings.mediaUrl` (their own settings edit it). */
const MEDIA_OWNING = new Set(["beforeafter", "videorecording", "screenrecording", "videorating", "videotimeline", "watchtime", "audiorec", "base:media_timeline"]);
import { InsertPipingButton } from "./PipingPicker";
import {
  FIELD_TYPES, nextCode, nextQuestionNaming, resequenceQuestionCodes, recodeOptionCode, recodeRowCode, renameQuestionCode,
  parsePastedOptions, pastedOptionNotes, insertPastedQuestions, planPaste, pasteIntoOption, optionsToPaste, type PasteMode,
  stripHtmlText, referencesTo, referencesToMany, pruneReferencesToMany,
  PIPE_TOKEN_RE,
  resolveMediaUrl,
  questionMediaList,
  legacyQuestionMediaHtml,
  effectiveScale,
  PHONE_FORMATS,
  POSTAL_FORMATS,
  hasPhoneFormat, hasPostalFormat,
  CURRENCIES,
  type QuestionReference,
  usedNames,
  addQuestion, duplicateQuestion, removeQuestion, moveQuestionBy, cloneQuestion,
  layoutColumns, MAX_LAYOUT_COLUMNS,
  rowOtherBoxSupported,
  applySemantic, inferSemantic, SEMANTICS, SEMANTIC_SPECS,
  dontKnowEligible, looksLikeOtherSpecify,
} from "@rescript/engine"; // also registers builtin question types
import { optionLogicHasEffect, isEmptyConditionTree } from "@rescript/schema";
import { useStudio, uid } from "./store";
import { LibraryInsertDialog } from "./LibraryInsertDialog";
import { CarriedOptionsPanel } from "./CarriedOptionsPanel";
import { BlockPlacementDialog, type BlockPlacementRequest } from "./BlockPlacementDialog";
import { insertBlockAt, moveBlockTo, applyBlockAutoCodes, codePrefix, type BlockPosition } from "@rescript/engine";
import {
  type PageRef, type BlockRef, listPages, listBlocks, wrapBlock, unwrapIfSingle, newBlockNode,
} from "./blockModel";
import { MoveQuestionModal } from "./MoveQuestion";

const RESPONSE_TYPES: ResponseType[] = [
  "single", "multi", "dropdown", "multi_dropdown", "text", "longtext",
  "numeric", "date", "time", "slider", "checkbox",
];

/**
 * THE UNIT AN ALLOCATION IS COUNTED IN.
 *
 * Budget Allocation, Percentage Allocation and Point Allocation were three
 * question types whose only difference was this string — "consolidating their
 * functionality into the Constant Sum question type with an appropriate
 * Unit/Scale toggle" is the review's own wording, and this is the toggle.
 * The value is what `sumUnit` stores and what the renderer prints after each
 * number, so an empty string is the plain whole-number case.
 */
const SUM_UNIT_PRESETS: { label: string; value: string }[] = [
  { label: "plain number", value: "" },
  { label: "percentage (%)", value: " %" },
  { label: "points (pts)", value: " pts" },
  { label: "currency ($)", value: " $" },
  { label: "currency (€)", value: " €" },
  { label: "currency (£)", value: " £" },
  { label: "currency (₹)", value: " ₹" },
];

/*
 * "None of above", "don't know" and "refused" used to be here. All three did
 * exactly what "exclusive" does — `isExclusiveOption` never distinguished
 * them — so the editor was offering four names for one behaviour, which the
 * September review reported. They fold into `exclusive` on parse now
 * (schema `normalizeOptionFlags`), so an existing option keeps working and
 * the picker stops promising a difference that was never there.
 */
const ALL_FLAGS: { value: string; label: string }[] = [
  { value: "exclusive", label: "exclusive" },
  { value: "other_specify", label: "other/specify" },
  { value: "anchor_top", label: "anchor top" },
  { value: "anchor_bottom", label: "anchor bottom" },
];

/** Context-aware option flags (req §2/§19): exclusive semantics only exist
 *  on multi-selects; a single-select never shows them. */
export function allowedFlagsFor(qtype: string): string[] {
  if (["single_select", "dropdown"].includes(qtype))
    return ["other_specify", "anchor_top", "anchor_bottom"];
  if (["ranking", "image_ranking"].includes(qtype))
    return ["anchor_top", "anchor_bottom"];
  /* constant sum: "Other, specify" per option (Excel item 1) — the box appears once the option holds an amount, and its text never counts toward the total */
  if (qtype === "allocation") return ["other_specify", "anchor_top", "anchor_bottom"];
  return ALL_FLAGS.map((f) => f.value);
}

/**
 * Flags that make sense on a matrix ROW (a statement), as opposed to a column
 * option (the scale point). Anchoring and exclusivity are row-level concepts
 * the engine already honours — the editor simply never offered them, so a
 * programmer could not pin "None of these" to the bottom of a grid.
 */
export function allowedRowFlagsFor(qtype: string, variant?: string | null): string[] {
  /* "other/specify" only where the grid draws the row's box (`rowOtherBoxSupported`, 07-10 review) */
  const base = ["anchor_top", "anchor_bottom", ...(rowOtherBoxSupported({ type: qtype, variant }) ? ["other_specify"] : [])];
  if (qtype === "matrix_multi") return [...base, "exclusive"];
  return base;
}


/**
 * THE ICON FIELD.
 *
 * The review found three things wrong with how an Icon Select option is
 * authored, and they compound. The icon was a bare text box labelled "emoji /
 * short text" with no hint of what belongs in it and no way to browse. Beside
 * it sat an Image URL which, when both were filled, silently won — so the
 * emoji the programmer had typed simply vanished with no explanation. And
 * long short-text ran out of the icon box in the preview.
 *
 * This is the first two: a picker so an emoji can be chosen rather than
 * remembered, and a plain statement, on the row itself, when the image beside
 * it is the one that will actually be drawn. The third is a wrap rule in the
 * renderer's stylesheet.
 */
const ICON_PALETTE = [
  "🏠", "🏢", "🏭", "🏪", "🏥", "🏫",
  "💼", "💻", "📱", "📺", "🎧", "📷",
  "🚗", "🚌", "🚲", "✈️", "🚆", "🛵",
  "🍎", "🍞", "☕", "🍺", "🥛", "🍫",
  "👕", "👟", "💄", "🧴", "💊", "🧻",
  "💳", "💰", "🏦", "📈", "🎁", "🛒",
  "⭐", "❤️", "👍", "👎", "✅", "❌",
  "😀", "🙂", "😐", "🙁", "😡", "🤔",
];

function IconField({ index, value, overridden, onChange }: {
  index: number; value: string; overridden: boolean; onChange(v: unknown): void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <span className="opt-icon opt-meta">
      <input className="input" style={{ width: 96, maxWidth: 96 }}
        placeholder="emoji / text" title="Emoji or a very short label"
        data-testid={`option-meta-icon-${index}`}
        value={value} onChange={(e) => onChange(e.target.value)} />
      <button className="btn small" type="button" title="Choose an icon"
        data-testid={`option-icon-pick-${index}`}
        onClick={() => setOpen((v) => !v)}>▾</button>
      {overridden && (
        <span className="chip warn" title="This option has an image URL, and an image is drawn instead of the icon"
          data-testid={`option-icon-overridden-${index}`}>image wins</span>
      )}
      {open && (
        <div className="opt-icon-menu" data-testid={`option-icon-menu-${index}`}>
          <div className="opt-icon-grid">
            {ICON_PALETTE.map((e) => (
              <button key={e} type="button" className="opt-icon-cell" title={e}
                onClick={() => { onChange(e); setOpen(false); }}>{e}</button>
            ))}
          </div>
          <button className="btn small ghost" type="button"
            onClick={() => { onChange(""); setOpen(false); }}>clear</button>
        </div>
      )}
    </span>
  );
}

const OPTION_WINDOW = 40;

/** Text questions whose answer is one box, so `settings.placeholder` applies. */
const SCALAR_TEXT_TYPES = ["open_text", "long_text"];

/**
 * AN OPEN FIELD THIS OPTION / ROW CARRIES (2026-10-24, client item A63): its
 * Constant Sum amount or grid cell (`defaultValue`), one composite cell per
 * open column (`cell:<columnId>`), or its "Other — specify" box
 * (`otherDefault`). Each gets a Default / piped value box under the row.
 */
export interface OpenFieldSpec { key: "defaultValue" | "otherDefault" | `cell:${string}`; label: string; accept: "text" | "number" }
/** rows are edited through the option editor; these are the row-only fields it carries through */
type RowExtras = { defaultValue?: unknown; otherDefault?: string; cellDefaults?: Record<string, unknown> };
const openFieldValue = (o: Option, key: OpenFieldSpec["key"]): unknown =>
  key === "defaultValue" ? o.defaultValue : key === "otherDefault" ? o.otherDefault : (o as RowExtras).cellDefaults?.[key.slice(5)];
const openFieldPatch = (o: Option, key: OpenFieldSpec["key"], next: string | undefined): Partial<Option> & RowExtras => {
  if (key === "defaultValue") return { defaultValue: next };
  if (key === "otherDefault") return { otherDefault: next };
  const cellDefaults = { ...((o as RowExtras).cellDefaults ?? {}) };
  if (next === undefined) delete cellDefaults[key.slice(5)]; else cellDefaults[key.slice(5)] = next;
  return { cellDefaults: Object.keys(cellDefaults).length ? cellDefaults : undefined };
};

function OptionRows({ options, onChange, showFlags = true, flagChoices, showImage = false, metaFields = [],
  enableLogic = false, questionId, onAfterDelete, onCodeCommit, countLimit, addLabel = "+ option", openFields, def, question }: {
  options: Option[]; onChange(opts: Option[]): void; showFlags?: boolean;
  flagChoices?: string[]; showImage?: boolean; metaFields?: MetaField[];
  /** the open fields of an option / row, each with a Default / piped value box (A63) */
  openFields?: (o: Option) => OpenFieldSpec[];
  def?: SurveyDefinition; question?: Question;
  /** per-option logic + piping controls (reqs §1–4, §21) */
  enableLogic?: boolean; questionId?: string;
  /** called after a removal so the owner can re-sequence codes */
  onAfterDelete?(): void;
  /**
   * CALLED WHEN A CODE FIELD IS LEFT (blur or Enter) with the code the field
   * held when focus entered and the code it holds now, so the owner can
   * retarget every reference — not on each keystroke, since a code being
   * typed passes through values ("2" → "" → "20") nothing should follow.
   */
  onCodeCommit?(from: string, to: string): void;
  /**
   * HOW MANY ENTRIES THIS QUESTION'S INTERACTION CAN CARRY (variant
   * `optionCount`). A Tinder deck draws two edges and a four-direction deck
   * four; anything past that was accepted by the editor, stored on the
   * question, and silently never drawn. "Users should not be allowed to add
   * more than 2 options … the option input should be restricted", and the
   * same for four. Absent = no limit, which is every ordinary list.
   */
  countLimit?: { min?: number; max?: number; reason?: string };
  /** the add button's words — a swipe deck adds a card ("+ Add card"), not an option */
  addLabel?: string;
}) {
  /** at the ceiling: "+ option" and the paste box must not push past it */
  const atMax = countLimit?.max != null && options.length >= countLimit.max;
  /** at the floor: removing one more would leave an unanswerable question */
  const atMin = countLimit?.min != null && options.length <= countLimit.min;
  /*
   * Codes go read-only once the survey has live responses. The canvas
   * surface froze them from the start; this panel — the one programmers
   * actually use — never did, so the guard existed and was unreachable.
   */
  const optStudio = useStudio();
  const frozen = optStudio.codesFrozen;
  const [filter, setFilter] = React.useState("");
  const [showAll, setShowAll] = React.useState(false);
  const [pasteOpen, setPasteOpen] = React.useState(false);
  const [pasteText, setPasteText] = React.useState("");
  /* EXPORT VALUES (2026-11-07): the value an option is written as in "Export values" files (a reversed scale, 5…1) */
  const [valuesOpen, setValuesOpen] = React.useState(() => options.some((o) => o.value !== undefined && o.value !== ""));
  /**
   * Paste box modes. REPLACE is the default: the box opens showing the list
   * as it is (`code<TAB>label`), so what you see is what you get after
   * import; options named by code or label keep their identity — codes,
   * flags, images, logic — so nothing that refers to them breaks. APPEND is
   * the explicit "add these after what I have" choice.
   */
  const [rawPasteMode, setPasteMode] = React.useState<PasteMode>("replace");
  /*
   * A frozen survey can only append. Deriving the effective mode rather than
   * relying on the disabled radio means the default ("replace") cannot leave
   * the Import button as a silent no-op on a study that went live while the
   * panel was open.
   */
  const pasteMode: PasteMode = frozen ? "append" : rawPasteMode;
  const openPaste = () => {
    if (!pasteOpen) {
      setPasteText(options.some((o) => o.label.trim()) ? optionsToPaste(options) : "");
      setPasteMode("replace");
    }
    setPasteOpen((v) => !v);
  };
  const pastePlan = React.useMemo(() => planPaste(options, pasteText, pasteMode), [options, pasteText, pasteMode]);
  const [logicOpen, setLogicOpen] = React.useState<string | null>(null);
  const pendingFocus = React.useRef<number | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  // after Enter/Backspace restructures the list, land focus on the right row
  React.useEffect(() => {
    if (pendingFocus.current == null) return;
    const idx = pendingFocus.current;
    pendingFocus.current = null;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-oidx="${idx}"]`);
    focusLabel(el);
  });

  /*
   * "OTHER — SPECIFY" BY ITS WORDS (2026-11-02). The box a respondent types into is drawn for an option FLAGGED
   * other/specify; an option merely labelled "Other (please specify)" or "Something else" was drawn as a plain
   * choice with nowhere to say what it was — the root cause of "the specify box does not appear". When a label
   * starts to read like one (engine `looksLikeOtherSpecify`) the flag is set with it. Only on that transition, so a
   * flag the researcher removes by hand stays removed; and only where this list offers the flag at all.
   */
  const canOther = showFlags && (flagChoices ?? ALL_FLAGS.map((x) => x.value)).includes("other_specify");
  const withOther = (o: Option, before?: string): Option =>
    canOther && !o.flags?.includes("other_specify") && looksLikeOtherSpecify(o.label) && !(before != null && looksLikeOtherSpecify(before))
      ? { ...o, flags: [...(o.flags ?? []), "other_specify"] as Option["flags"] } : o;
  const set = (i: number, patch: Partial<Option>) =>
    onChange(options.map((o, j) => (j === i ? (patch.label !== undefined ? withOther({ ...o, ...patch }, o.label) : { ...o, ...patch }) : o)));
  /* the code a code field held when focus entered — one field has focus at a time */
  const codeAtFocus = React.useRef<string | null>(null);
  const commitCode = (e: React.FocusEvent<HTMLInputElement> | React.KeyboardEvent<HTMLInputElement>) => {
    const from = codeAtFocus.current;
    codeAtFocus.current = null;
    const to = e.currentTarget.value;
    if (from != null && from !== to) onCodeCommit?.(from, to);
  };

  /**
   * New codes are `max(existing) + 1`. Using the list LENGTH — as this did —
   * produces a duplicate the moment anything has been deleted (delete #2 of 5,
   * add one, and the new option is also coded 5), and duplicate codes silently
   * corrupt every code-keyed lookup: logic, piping, exports, stored answers.
   * It also numbered the first five rows 2,3,4,5,6 whenever a blank row
   * already existed.
   */
  const insertAfter = (i: number) => {
    const next = [...options];
    /*
     * A MINTED id, not a derived one (§43). An element created here gets an id
     * that was never a function of its code or its position, so renaming or
     * renumbering it later cannot move it. `ensureElementIds` only derives ids
     * for elements that predate this — it never overwrites one that exists.
     */
    next.splice(i + 1, 0, { id: uid("opt"), code: nextCode(options), label: "", flags: [] } as Option);
    pendingFocus.current = i + 1;
    onChange(next);
  };

  /*
   * The label is a rich-text field now (`InlineRichText`), with the same
   * keyboard contract as the input it replaced: Enter = new option below
   * (req §5); Backspace on an empty label = remove + focus previous (req §6);
   * arrows move between options; a multi-line paste splits into options
   * (req §7). The field reports the keys; the list they act on is here.
   */
  const removeEmpty = (i: number) => {
    if (options.length <= 1) return;
    pendingFocus.current = Math.max(0, i - 1);
    onChange(options.filter((_, j) => j !== i));
    onAfterDelete?.();
  };
  const moveFocus = (i: number, dir: -1 | 1) => {
    focusLabel(rootRef.current?.querySelector<HTMLElement>(`[data-oidx="${i + dir}"]`));
  };
  const onLabelPasteLines = (text: string, i: number): boolean => {
    /* codes come from the engine (pasteIntoOption): a placeholder row keeps its slot, a new question numbers from 1 */
    const plan = pasteIntoOption(options, i, text);
    if (!plan) return false;
    const prior = new Map(options.map((o) => [o.id, o]));
    const next = plan.options.map((o) => {
      const was = o.id ? prior.get(o.id) : undefined;
      if (was === o) return o;
      return was ? withOther(o, was.label) : withOther({ ...o, id: uid("opt") } as Option);
    });
    pendingFocus.current = plan.focus;
    setShowAll(true); // the pasted rows must be mounted for focus to land
    onChange(next);
    /* notes written in the list ("[RANDOMIZE]", "None [EXCLUSIVE]") go to the question, not into a label */
    applyPasteNotes(optStudio, questionId, pastedOptionNotes(text), i);
    return true;
  };

  /*
   * The paste box builds a whole new option list. Options it CARRIED OVER keep
   * their ids (planPaste preserves the objects it matched); options it created
   * have none, so they are minted here rather than left to be derived from a
   * code later.
   */
  const importPaste = () => {
    if (parsePastedOptions(pasteText, 1).length === 0) return;
    /*
     * The freeze reaches the paste box too. Every OTHER way of changing a
     * code is disabled once the survey has live responses, and this one was
     * not — which made it the one control that could still re-code a fielded
     * study, and the one most likely to be used for a bulk option edit.
     * Replace mode removes options and mints fresh codes for any line that
     * matches neither an explicit code nor a label
     * (`optionsPaste.ts:103-118`), so every respondent who chose an old code
     * is silently recorded as something else.
     *
     * APPEND stays available: adding options after the existing ones cannot
     * disturb an answer already collected, and refusing it would make the
     * freeze more annoying than it needs to be.
     */
    if (frozen && pasteMode === "replace") return;
    onChange(pastePlan.options.map((o) => (o.id ? o : withOther({ ...o, id: uid("opt") }))));
    applyPasteNotes(optStudio, questionId, pastedOptionNotes(pasteText), pasteMode === "append" ? options.length : 0);
    if (pastePlan.removed > 0) onAfterDelete?.();
    setFilter("");
    setShowAll(true);
    setPasteText("");
    setPasteOpen(false);
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= options.length) return;
    const next = [...options];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  const flags = ALL_FLAGS.filter((f) => (flagChoices ?? ALL_FLAGS.map((x) => x.value)).includes(f.value));
  const f = filter.trim().toLowerCase();
  // Showing the search box only while the list is long meant that deleting
  // back under the threshold unmounted it with the filter still applied — the
  // rows vanished and there was no control left to clear it.
  const big = options.length > OPTION_WINDOW || f.length > 0;
  let visible = options
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => !f || o.label.toLowerCase().includes(f) || String(o.code).toLowerCase().includes(f));
  const total = visible.length;
  if (!showAll && visible.length > OPTION_WINDOW) visible = visible.slice(0, OPTION_WINDOW);

  return (
    <div ref={rootRef}>
      {big && (
        <div className="row" style={{ marginBottom: 6 }}>
          <input className="input" style={{ maxWidth: 260 }} placeholder={`search ${options.length} options…`}
            value={filter} onChange={(e) => { setFilter(e.target.value); setShowAll(false); }} />
          <span className="muted" style={{ fontSize: 12.5 }}>
            showing {visible.length} of {total}{f ? " matching" : ""}
          </span>
          {total > visible.length && (
            <button className="btn small" onClick={() => setShowAll(true)}>show all</button>
          )}
        </div>
      )}
      {visible.map(({ o, i }) => {
        const hasLogic = optionLogicHasEffect(o.logic) || !isEmptyConditionTree(o.visibleIf);
        return (
        <React.Fragment key={i}>
        <div className={`opt-row ${logicOpen === String(o.code) ? "logic-open" : ""}`}>
          <input className="input code-input" value={String(o.code)} data-testid="option-code"
            disabled={frozen}
            onChange={(e) => set(i, { code: e.target.value })}
            /* references follow the code once the edit is done — see onCodeCommit */
            onFocus={(e) => { codeAtFocus.current = e.currentTarget.value; }}
            onBlur={commitCode}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
            title={frozen
              ? "Codes are frozen once this survey has live responses — moving a code would rewrite what a respondent said"
              : "code"} />
          {valuesOpen && (
            <input className="input code-input" data-testid="option-export-value" placeholder={String(o.code)}
              value={o.value === undefined ? "" : String(o.value)} title="Export value — written instead of the code when an export uses “Export values”. Empty = the code."
              onChange={(e) => { const t = e.target.value; set(i, { value: t === "" ? undefined : /^-?\d+(\.\d+)?$/.test(t.trim()) ? Number(t.trim()) : t }); }} />
          )}
          <InlineRichText className="grow" value={o.label} index={i} testId="option-label" questionId={questionId}
            onChange={(label) => set(i, { label })}
            onEnter={() => insertAfter(i)}
            onBackspaceEmpty={() => removeEmpty(i)}
            onArrow={(dir) => moveFocus(i, dir)}
            onPasteLines={(text) => onLabelPasteLines(text, i)}
            placeholder="label — Enter adds the next option" />
          {showImage && (
            <div className="opt-meta" style={{ width: 200, maxWidth: 200 }}>
              <MediaUrlInput compact placeholder="image URL" testId={`option-image-${i}`} questionId={questionId} accept={["image"]}
                value={o.imageUrl} onChange={(v) => set(i, { imageUrl: v })}
                customize={{
                  display: o.imageDisplay, alt: o.imageAlt, label: o.label,
                  onApply: (imageUrl, imageDisplay, imageAlt) => set(i, { imageUrl, imageDisplay, imageAlt }),
                }} />
            </div>
          )}
          {metaFields.map((mf) => {
            const cur = o.meta?.[mf.key];
            const setMeta = (v: unknown) => {
              const meta = { ...(o.meta ?? {}) };
              if (v === undefined || v === "" || v === false) delete meta[mf.key]; else meta[mf.key] = v;
              set(i, { meta: Object.keys(meta).length ? meta : undefined });
            };
            if (mf.kind === "check") {
              return (
                <label key={mf.key} className="row" style={{ gap: 4, fontSize: 12.5 }} title={mf.label}>
                  <input type="checkbox" checked={!!cur} data-testid={`option-meta-${mf.key}-${i}`}
                    onChange={(e) => setMeta(e.target.checked)} />
                  {mf.label}
                </label>
              );
            }
            if (mf.kind === "icon") {
              return (
                <IconField key={mf.key} index={i} value={cur == null ? "" : String(cur)}
                  overridden={!!o.imageUrl} onChange={setMeta} />
              );
            }
            return (
              <input key={mf.key} className="input opt-meta"
                /* `maxWidth`, not `width`: these were fixed pixels that could
                   not give, so on a product option 520px of them squeezed the
                   label — the field the option is actually about — down to
                   nothing. They shrink first now. */
                style={{ width: mf.width ?? 120, maxWidth: mf.width ?? 120 }}
                type={mf.kind === "number" ? "number" : "text"}
                placeholder={mf.placeholder ?? mf.label} title={mf.label}
                data-testid={`option-meta-${mf.key}-${i}`}
                value={cur == null ? "" : String(cur)}
                onChange={(e) => setMeta(mf.kind === "number" ? (e.target.value === "" ? undefined : Number(e.target.value)) : e.target.value)} />
            );
          })}
          {showFlags && (
            /**
             * Option properties are INDEPENDENT and combine freely.
             *
             * This was a single-value <select>: choosing "exclusive" erased
             * "other/specify", so the commonest requirement in survey research
             * — an "Other: ____" that is also exclusive, or a "None of these"
             * anchored to the bottom — could not be expressed at all. The
             * engine always supported a list; only the editor insisted on one.
             */
            <details className="opt-flags" onClick={(e) => e.stopPropagation()}>
              <summary className={(o.flags?.length ?? 0) > 0 ? "has" : ""}
                title="Option properties — combine as many as you need"
                data-testid={`option-flags-${i}`}>
                {(o.flags?.length ?? 0) > 0
                  ? o.flags!.map((f2) => ALL_FLAGS.find((x) => x.value === f2)?.label ?? f2).join(" + ")
                  : "properties…"}
              </summary>
              <div className="opt-flags-menu">
                {flags.map((fl) => {
                  const on = o.flags?.includes(fl.value as any) ?? false;
                  return (
                    <label key={fl.value} className="opt-flag-row">
                      <input type="checkbox" checked={on}
                        data-testid={`option-flag-${i}-${fl.value}`}
                        onChange={(e) => {
                          const cur = new Set(o.flags ?? []);
                          if (e.target.checked) cur.add(fl.value as any);
                          else cur.delete(fl.value as any);
                          // anchor top and bottom are the one genuinely
                          // exclusive pair — an option cannot be pinned to
                          // both ends of the list
                          if (e.target.checked && fl.value === "anchor_top") cur.delete("anchor_bottom" as any);
                          if (e.target.checked && fl.value === "anchor_bottom") cur.delete("anchor_top" as any);
                          set(i, { flags: [...cur] as any });
                        }} />
                      {fl.label}
                    </label>
                  );
                })}
                {(o.flags?.length ?? 0) > 0 && (
                  <button className="btn small" onClick={() => set(i, { flags: [] })}>clear</button>
                )}
              </div>
            </details>
          )}
          {enableLogic && (
            <button className={`btn small ${hasLogic ? "has-logic" : ""}`} data-testid={`option-logic-${i}`}
              title="Option-level logic: always show / hide, conditions, eligibility, ordering"
              onClick={() => setLogicOpen(logicOpen === String(o.code) ? null : String(o.code))}>
              {o.logic?.visibility === "always_show" ? "◉ show"
                : o.logic?.visibility === "always_hide" ? "◌ hide"
                : hasLogic ? "⑂ logic" : "⑂"}
            </button>
          )}
          {/* one group, pinned to the end of the row — these were the buttons
              the review's screenshot showed cut in half by the panel edge */}
          <span className="opt-actions">
            <button className="btn small" onClick={() => move(i, -1)}>↑</button>
            <button className="btn small" onClick={() => move(i, 1)}>↓</button>
            <button className="btn small danger" disabled={atMin}
              title={atMin ? `This question needs at least ${countLimit!.min}${countLimit!.reason ? ` — ${countLimit!.reason}` : ""}` : undefined}
              onClick={() => { if (atMin) return; onChange(options.filter((_, j) => j !== i)); onAfterDelete?.(); }}>×</button>
          </span>
        </div>
        {enableLogic && logicOpen === String(o.code) && (
          <OptionLogicEditor
            title={`Logic for “${markupToText(o.label) || o.code}”`}
            logic={o.logic}
            visibleIf={o.visibleIf}
            onChange={(patch) => set(i, patch as Partial<Option>)} />
        )}
        {/* Default / piped value, one box per open field of this option or row (A63) */}
        {openFields && def && (() => {
          const fields = openFields(o);
          if (!fields.length) return null;
          return (
            <div className="row opt-defaults" data-testid="option-defaults" data-code={String(o.code)} style={{ flexWrap: "wrap", gap: 10, margin: "2px 0 6px 30px", fontSize: 12.5 }}>
              {fields.map((f) => (
                <span key={f.key} className="row" style={{ gap: 4, alignItems: "center" }}>
                  <span className="muted">{f.label}</span>
                  <DefaultValueBox compact def={def} q={question} accept={f.accept} label={f.label}
                    testId={`default-${f.key.replace(":", "-")}-${String(o.code)}`}
                    value={openFieldValue(o, f.key)}
                    onChange={(next) => set(i, openFieldPatch(o, f.key, next) as Partial<Option>)} />
                </span>
              ))}
            </div>
          );
        })()}
        </React.Fragment>
        );
      })}
      <div className="row">
        <button className="btn small" data-testid="add-option" disabled={atMax}
          title={atMax ? `This question takes at most ${countLimit!.max}${countLimit!.reason ? ` — ${countLimit!.reason}` : ""}` : undefined}
          onClick={() => { if (!atMax) insertAfter(options.length - 1); }}>
          {addLabel} <span className="muted" style={{ fontSize: 11.5 }}>(or press Enter)</span>
        </button>
        {/*
          * "+ Column" and "Paste Options" side by side read as two ways to do
          * the same thing — "having both options can be confusing because it
          * is not clear which one should be used for adding columns". They do
          * different jobs, so each now says which: one adds a single entry,
          * the other imports a whole list at once.
          */}
        <button className="btn small" data-testid="toggle-paste" data-command={BLOCK_COMMANDS.PASTE_OPTIONS}
          disabled={atMax && !pasteOpen}
          title={atMax ? `This question takes at most ${countLimit!.max}` : "Import a whole list at once — one entry per line"}
          onClick={openPaste}>
          {pasteOpen ? "hide paste box" : "📋 paste a list"}
        </button>
        <button className={`btn small${valuesOpen ? " primary" : ""}`} data-testid="toggle-export-values" aria-pressed={valuesOpen}
          title="Give each option an export value (e.g. score a scale 5…1) — used by exports set to “Export values”; the stored code never changes"
          onClick={() => setValuesOpen((v) => !v)}>Export values</button>
        <span className="muted" style={{ fontSize: 11.5, alignSelf: "center" }}>
          “+ option” adds one; “paste a list” imports many at once.
        </span>
      </div>
      {pasteOpen && (
        <div className="paste-box" data-testid="paste-panel">
          {frozen && (
            <div className="chip warn" data-testid="paste-frozen" style={{ display: "block", marginBottom: 6 }}>
              This survey has live responses, so option codes are fixed. You can append options; replacing the list is not available.
            </div>
          )}
          <div className="row" style={{ alignItems: "center", gap: 10 }}>
            <span className="muted" style={{ fontSize: 12.5 }}>On import:</span>
            <label className="row" style={{ gap: 4, fontSize: 13 }}>
              <input type="radio" name={`paste-mode-${questionId ?? "x"}`} data-testid="paste-mode-replace"
                disabled={frozen}
                title={frozen ? "This survey has live responses, so option codes are fixed. You can still append." : undefined}
                checked={pasteMode === "replace"} onChange={() => setPasteMode("replace")} />
              Replace the list
            </label>
            <label className="row" style={{ gap: 4, fontSize: 13 }}>
              <input type="radio" name={`paste-mode-${questionId ?? "x"}`} data-testid="paste-mode-append"
                checked={pasteMode === "append"} onChange={() => { setPasteMode("append"); if (pasteText === optionsToPaste(options)) setPasteText(""); }} />
              Append to the list
            </label>
          </div>
          <textarea className="ta" data-testid="paste-box" rows={Math.min(14, Math.max(4, pasteText.split("\n").length + 1))}
            placeholder={pasteMode === "append"
              ? "Paste the options to ADD — one per line.\nNumbering (1. / 1)) and bullets (- * •) are cleaned automatically.\nUse code<TAB>label to set codes."
              : "Paste the new list here — one per line. This REPLACES the options above.\nKeep code<TAB>label lines to keep an option's code (and everything that refers to it)."}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)} />
          <div className="row" style={{ alignItems: "center" }}>
            <button className="btn small primary" data-testid="import-options" onClick={importPaste}
              disabled={parsePastedOptions(pasteText, 1).length === 0}>
              {pasteMode === "replace" ? "Replace" : "Append"} {parsePastedOptions(pasteText, 1).length || ""} option{parsePastedOptions(pasteText, 1).length === 1 ? "" : "s"}
            </button>
            <span className="muted" style={{ fontSize: 12.5 }} data-testid="paste-summary">
              {pasteMode === "replace"
                ? `keeps ${pastePlan.kept} · adds ${pastePlan.added} · removes ${pastePlan.removed}`
                : `adds ${pastePlan.added} after the existing ${options.length}`}
            </span>
          </div>
          {pasteMode === "replace" && pastePlan.removed > 0 && (
            <div className="muted" style={{ fontSize: 12.5, color: "var(--warn, #b45309)" }} data-testid="paste-removes">
              ⚠ Removes option{pastePlan.removed === 1 ? "" : "s"} {pastePlan.removedCodes.map(String).join(", ")} — any logic, piping or masking that names them will be flagged by the linter.
              {" "}Once this survey has live responses, replacing the list is blocked: every respondent who chose a removed code would be recorded as something else.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ColumnEditor({ q, onChange, allowedTypes }: {
  q: Question;
  onChange(cols: QuestionColumn[]): void;
  /**
   * WHICH RESPONSE TYPES THIS GRID MAY USE (variant `columnTypes`).
   *
   * "Most of these options are not relevant to the selected Matrix subtype …
   * when Numeric Matrix is selected the column type should automatically be
   * set to Numeric, remove all other options from the column-type dropdown."
   * A Numeric Matrix with a Date column is a configuration nobody meant, and
   * a Constant Sum that cannot add up is worse. Undefined = the full list,
   * which is what Mixed-Type Matrix is for.
   */
  allowedTypes?: string[];
}) {
  const cols = q.columns;
  const types = allowedTypes?.length
    ? RESPONSE_TYPES.filter((t) => allowedTypes.includes(t))
    : RESPONSE_TYPES;
  /** the type a new column gets: the first this grid actually allows */
  const defaultType = (types[0] ?? "text") as ResponseType;
  /*
   * A SLIDER COLUMN THAT ARRIVES AS A SLIDER. `SliderCell` draws a real
   * range control only when the column has BOTH ends — without them it keeps
   * the number box, which is exactly what the review saw: "when Slider is
   * selected as the column type, the current Preview only displays an
   * open-end input box". Choosing the type now seeds the range, so the
   * control the author picked is the control they get.
   */
  const withTypeDefaults = (c: QuestionColumn, responseType: ResponseType): Partial<QuestionColumn> =>
    responseType === "slider" && c.min == null && c.max == null
      ? { responseType, min: 0, max: 100, step: 1 }
      : { responseType };
  const set = (i: number, patch: Partial<QuestionColumn>) =>
    onChange(cols.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const colDef = useStudio().def;
  /* COLUMN-LEVEL LOGIC (2026-11-07, Excel item 2): the option logic model on a column — always show / always hide /
     show when / hide when — the same editor as an option's, run by the same eligibility stage (carryforward runColumns) */
  const [logicOpen, setLogicOpen] = React.useState<string | null>(null);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= cols.length) return;
    const next = [...cols];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div>
      {cols.map((c, i) => (
        <div key={c.id} className="card" style={{ padding: 10 }} data-testid="column-card" data-column={c.id}>
          {/* every column is its own element (2026-11-13): named, numbered, with its own settings and logic */}
          <div className="flabel" style={{ marginBottom: 4 }} data-testid="column-heading">
            Column {i + 1}
            {c.logic?.visibility === "always_hide" ? " · always hidden" : c.logic?.visibility === "show_when" ? " · shown when…" : c.logic?.visibility === "hide_when" ? " · hidden when…" : c.visibleIf ? " · shown when…" : ""}
          </div>
          <div className="row" style={{ marginBottom: 6 }}>
            <InlineRichText className="grow" value={c.label} placeholder="Column label" testId="column-label" pasteField="title"
              onChange={(label) => set(i, { label })} />
            {/* one allowed type is not a choice — say what it is instead of
                offering a dropdown that can only be re-picked */}
            {/*
              * THE COLUMN'S OWN TYPE, ALWAYS (2027-01-01). With one allowed type this printed `types[0]` — what the
              * GRID allows — whatever the column actually was, so a Numeric Matrix whose first column was a row of
              * radio buttons said "numeric" here while the respondent saw a single-select grid. A column whose type
              * the grid does not allow is now shown as what it is, marked, with the way to correct it beside it.
              */}
            {types.length === 1 && c.responseType === types[0] ? (
              <span className="chip" data-testid="column-type-fixed" style={{ width: 140, justifyContent: "center" }}>
                {types[0]}
              </span>
            ) : !types.includes(c.responseType as (typeof types)[number]) ? (
              <span className="row" style={{ gap: 6 }}>
                <span className="chip warn" data-testid="column-type-mismatch" title={`This grid takes ${types.join(" / ")} columns; this one is ${c.responseType}.`} style={{ justifyContent: "center" }}>
                  {c.responseType} — not a {types.join(" / ")} column
                </span>
                <button className="btn small" data-testid="column-type-fix"
                  onClick={() => set(i, { ...withTypeDefaults(c, types[0] as ResponseType), ...(["single", "multi", "dropdown", "multi_dropdown"].includes(types[0]) ? {} : { options: [] }) })}>
                  Make it {types[0]}
                </button>
              </span>
            ) : (
              <select className="select" style={{ width: 140 }} value={c.responseType} data-testid="column-type"
                onChange={(e) => set(i, withTypeDefaults(c, e.target.value as ResponseType))}>
                {types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            )}
            <input className="input mono" style={{ width: 120 }} value={c.variableStem}
              title="variable stem — variables become STEM_<row>"
              onChange={(e) => set(i, { variableStem: e.target.value.toUpperCase() })} />
            <button className={`btn small ${c.logic || c.visibleIf ? "primary" : ""}`} data-testid="column-logic-toggle"
              title="Show / hide this column: always show, always hide, show when, hide when"
              onClick={() => setLogicOpen(logicOpen === c.id ? null : c.id)}>
              {c.logic?.visibility === "always_hide" ? "◌ hide" : c.logic?.visibility === "always_show" ? "● show" : c.logic || c.visibleIf ? "⑂ logic" : "⑂"}
            </button>
            <button className="btn small" onClick={() => move(i, -1)}>↑</button>
            <button className="btn small" onClick={() => move(i, 1)}>↓</button>
            <button className="btn small danger" onClick={() => onChange(cols.filter((_, j) => j !== i))}>×</button>
          </div>
          {logicOpen === c.id && (
            <div data-testid="column-logic">
              <OptionLogicEditor
                title={`Logic for column “${markupToText(c.label) || c.id}”`}
                logic={c.logic}
                visibleIf={c.visibleIf}
                onChange={(patch) => set(i, patch as Partial<QuestionColumn>)} />
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>A hidden column takes no input and stores nothing; row logic and question logic still apply.</div>
            </div>
          )}
          {["single", "multi", "dropdown", "multi_dropdown"].includes(c.responseType) && (
            <OptionRows options={c.options} showFlags={false} enableLogic questionId={q.id}
              onChange={(opts) => set(i, { options: opts })} />
          )}
          <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }}>
            {(c.responseType === "numeric" || c.responseType === "slider") && (
              <>
                <input className="input" style={{ width: 76 }} type="number" placeholder="min" data-testid="column-min"
                  value={c.min ?? ""} onChange={(e) => set(i, { min: e.target.value === "" ? undefined : Number(e.target.value) })} />
                <input className="input" style={{ width: 76 }} type="number" placeholder="max" data-testid="column-max"
                  value={c.max ?? ""} onChange={(e) => set(i, { max: e.target.value === "" ? undefined : Number(e.target.value) })} />
                {c.responseType === "slider" && (
                  <input className="input" style={{ width: 76 }} type="number" placeholder="step" data-testid="column-step"
                    value={c.step ?? ""} onChange={(e) => set(i, { step: e.target.value === "" ? undefined : Number(e.target.value) })} />
                )}
              </>
            )}
            {/*
              * A NUMBER COLUMN'S KIND (October 2026 review): "Column: Quantity
              * Type: Integer … Column: Price Type: Currency". Whole numbers are
              * the `integer` rule the cell validator already runs; a currency
              * column draws its symbol beside every cell.
              */}
            {c.responseType === "numeric" && (
              <>
                <label className="row" style={{ gap: 4, fontSize: 13 }}>
                  <input type="checkbox" data-testid="column-integer"
                    checked={c.validation.some((v) => v.kind === "integer")}
                    onChange={(e) => set(i, {
                      validation: e.target.checked
                        ? [...c.validation.filter((v) => v.kind !== "integer"), { kind: "integer" as const }]
                        : c.validation.filter((v) => v.kind !== "integer"),
                    })} /> whole numbers
                </label>
                <select className="select" style={{ width: 150 }} data-testid="column-currency"
                  title="Show a currency symbol in every cell of this column"
                  value={String(c.meta?.currencyCode ?? "")}
                  onChange={(e) => set(i, { meta: { ...(c.meta ?? {}), currencyCode: e.target.value || undefined } })}>
                  <option value="">no currency</option>
                  {CURRENCIES.map((cur) => <option key={cur.code} value={cur.code}>{cur.symbol} {cur.code}</option>)}
                </select>
              </>
            )}
            {/*
              * HOW MANY OF A MULTI COLUMN'S OPTIONS MAY BE PICKED.
              * "When the user selects Multi Select or Multi Dropdown as a
              * column type, add Minimum Selection and Maximum Selection …
              * the respondent should be required to select between 1 and 3
              * options." The cell validator already runs `min_selections` /
              * `max_selections` per column (validate.ts, composite branch) —
              * there was simply no way to author them.
              */}
            {(c.responseType === "multi" || c.responseType === "multi_dropdown") && (
              <>
                <input className="input" style={{ width: 96 }} type="number" min={0} placeholder="min picks"
                  data-testid="column-min-selections"
                  value={(c.validation.find((v) => v.kind === "min_selections")?.value as number) ?? ""}
                  onChange={(e) => set(i, {
                    validation: [
                      ...c.validation.filter((v) => v.kind !== "min_selections"),
                      ...(e.target.value === "" ? [] : [{ kind: "min_selections" as const, value: Number(e.target.value) }]),
                    ],
                  })} />
                <input className="input" style={{ width: 96 }} type="number" min={0} placeholder="max picks"
                  data-testid="column-max-selections"
                  value={(c.validation.find((v) => v.kind === "max_selections")?.value as number) ?? ""}
                  onChange={(e) => set(i, {
                    validation: [
                      ...c.validation.filter((v) => v.kind !== "max_selections"),
                      ...(e.target.value === "" ? [] : [{ kind: "max_selections" as const, value: Number(e.target.value) }]),
                    ],
                  })} />
              </>
            )}
            <input className="input" style={{ width: 110 }} placeholder="width e.g. 120px"
              value={c.width ?? ""} onChange={(e) => set(i, { width: e.target.value || undefined })} />
            {/*
              * 2026-11-13: "Read only" and "Required" were here on every column, duplicating Question Properties.
              * They are no longer offered. A column that already carries one keeps it (nothing changes in a saved
              * survey) and shows a chip that removes it, so it can never be stuck on.
              */}
            {c.readOnly && (
              <button className="chip" data-testid="column-readonly-legacy" title="Set on this column earlier — click to remove"
                onClick={() => set(i, { readOnly: false })}>read-only ×</button>
            )}
            {c.validation.some((v) => v.kind === "required") && (
              <button className="chip" data-testid="column-required-legacy" title="Set on this column earlier — click to remove (the question's Required setting covers every cell)"
                onClick={() => set(i, { validation: c.validation.filter((v) => v.kind !== "required") })}>required ×</button>
            )}
          </div>
          <input className="input mono" style={{ marginTop: 6 }}
            placeholder="calculated expression (makes cell read-only), e.g. RATING_{{row}} * 2"
            value={c.expression ?? ""}
            onChange={(e) => set(i, { expression: e.target.value || undefined })} />
          {/* DEFAULT / PIPED VALUE for every cell of an open column (A63); a row's own cell default wins */}
          {!c.expression && ["text", "longtext", "numeric", "slider"].includes(String(c.responseType)) && (
            <DefaultValueBox def={colDef} q={q} accept={c.responseType === "text" || c.responseType === "longtext" ? "text" : "number"}
              label="Default / piped value (every cell of this column — a row's own default wins)"
              testId={`default-column-${c.id}`}
              value={c.defaultValue}
              onChange={(next) => set(i, { defaultValue: next })} />
          )}
        </div>
      ))}
      <button className="btn small" data-testid="add-column" onClick={() =>
        onChange([...cols, {
          id: uid("col"), label: `Column ${cols.length + 1}`, responseType: defaultType,
          variableStem: `${q.variableName}_C${cols.length + 1}`, options: [], validation: [],
          readOnly: false, flags: [],
          ...(defaultType === "slider" ? { min: 0, max: 100, step: 1 } : {}),
        }])}>
        + column
      </button>
    </div>
  );
}

/**
 * Form-field editor for Open Text List / Numeric List (reqs §3–5):
 * every row gets its own label, field type, required flag, placeholder and
 * min/max validation — no predefined label restrictions.
 */
function FieldRowsEditor({ q, patch, patchSettings, onCodeCommit }: {
  q: Question;
  patch(p: Partial<Question>): void;
  patchSettings(p: Partial<Question["settings"]>): void;
  /** a row code was edited and the field left: `from` → `to`, so references can follow (see OptionRows) */
  onCodeCommit?(from: string, to: string): void;
}) {
  const rows = q.rows;
  /* a field row's code is its variable suffix — same freeze, same reason */
  const fieldsStudio = useStudio();
  const frozen = fieldsStudio.codesFrozen;
  const fieldsDef = fieldsStudio.def;
  const codeAtFocus = React.useRef<string | null>(null);
  const commitCode = (e: React.FocusEvent<HTMLInputElement>) => {
    const from = codeAtFocus.current;
    codeAtFocus.current = null;
    if (from != null && from !== e.currentTarget.value) onCodeCommit?.(from, e.currentTarget.value);
  };
  /*
   * WHAT THIS VARIANT'S FIELDS MAY BE.
   *
   * There is one field-type dropdown in the Studio and it offered all twelve
   * types to every list question, so a Numeric Range's From could be set to
   * Long Text or Email and the "+ field" button could turn a two-ended range
   * into a three-ended one. A variant may now say otherwise; one that says
   * nothing behaves exactly as before.
   */
  const fieldSpec = resolveVariant(q.variant)?.fields;
  const fieldTypes = fieldSpec?.types
    ? FIELD_TYPES.filter((t) => fieldSpec.types!.includes(t.value))
    : FIELD_TYPES;
  const fieldsFixed = !!fieldSpec?.fixed;
  const [condOpen, setCondOpen] = React.useState<number | null>(null);
  const setRow = (i: number, p: Partial<Question["rows"][number]>) =>
    patch({ rows: rows.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  /*
   * ONE TYPE FOR BOTH ENDS (`fields.sameType`). "If the user selects Date for
   * From, the To field should automatically change to Date" — a range whose
   * ends are a date and a time is not a range.
   */
  const setType = (i: number, fieldType: Question["rows"][number]["fieldType"]) =>
    fieldSpec?.sameType
      ? patch({ rows: rows.map((r) => ({ ...r, fieldType })) })
      : setRow(i, {
        fieldType,
        /* a field made a phone field now offers the respondent the country-code list until a country is set */
        ...(fieldType === "phone" && rows[i].meta?.phoneCountry == null ? { meta: { ...(rows[i].meta ?? {}), phoneCountry: "pick" } } : {}),
      });
  /*
   * Min / max mean a length for text and a value for numbers. For a date, a
   * time, an email, a phone number, a web address or a postal code they mean
   * nothing the respondent would recognise — the format is the rule — so the
   * inputs are not drawn ("only the validation/settings relevant to that type
   * should appear").
   */
  const BOUNDED = ["text", "longtext", "number", "decimal", "integer", "currency", "hours"];
  /* the Contact Form's "+ Address section": the four address fields in one step, with codes nothing else uses */
  const addAddressSection = () => {
    const used = new Set(rows.map((r) => String(r.code)));
    const code = (base: string) => { let c = base, n = 2; while (used.has(c)) c = `${base}${n++}`; used.add(c); return c; };
    const mk = (base: string, label: string, fieldType: "text" | "zip", required: boolean) =>
      ({ id: uid("row"), code: code(base), label, fieldType, required, flags: [], validation: [] }) as any;
    patch({
      rows: [...rows,
        mk("street", "Street Address", "text", true),
        mk("city", "City", "text", true),
        mk("state", "State / Region", "text", false),
        mk("zip", "ZIP / Postal Code", "zip", true)],
    });
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    patch({ rows: next });
  };
  const numericTypes = ["number", "decimal", "integer", "currency"];
  const getBound = (r: Question["rows"][number], kind: string) =>
    r.validation?.find((v) => v.kind === kind)?.value ?? "";
  const setBound = (i: number, kind: string, raw: string) => {
    const r = rows[i];
    const rest = (r.validation ?? []).filter((v) => v.kind !== kind);
    setRow(i, {
      validation: raw === "" ? rest : [...rest, { kind: kind as any, value: Number(raw) }],
    });
  };

  return (
    <>
      <h3 className="sec">Fields — each row is its own typed, validated variable</h3>
      {/* display options for every field of this question (07-10 review, Suraj #6) */}
      {rows.length > 0 && !fieldSpec?.range && (q.type === "text_list" || q.type === "numeric_list") && (
        <div className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
          <span className="muted" style={{ fontSize: 12.5 }}>Label position</span>
          <span className="seg" role="radiogroup" aria-label="Label position" data-testid="field-label-pos">
            {([["left", "Left of the box"], ["above", "Above the box"], ["right", "Right of the box"]] as const).map(([v, label]) => {
              const on = (q.settings.fieldLabelPosition ?? "left") === v;
              return (
                <button key={v} type="button" role="radio" aria-checked={on}
                  className={`seg-btn${on ? " on" : ""}`} data-testid={`field-label-pos-${v}`}
                  onClick={() => patchSettings({ fieldLabelPosition: v === "left" ? undefined : v })}>{label}</button>
              );
            })}
          </span>
        </div>
      )}
      {rows.length === 0 && (
        q.settings.listCount != null || q.type === "text_list" || q.type === "numeric_list" ? (
          /*
           * THE OLDER NUMBERED LIST (07-10 review, Suraj #3). A question with
           * no fields draws N identical numbered boxes that share one
           * Required. It is no longer something to author — the item-count
           * box is gone — but a survey that has one keeps drawing it, and
           * this turns it into N ordinary fields in one step. Not while the
           * survey has live responses: the answer would change shape from a
           * list to named fields under them.
           */
          <div className="card" style={{ padding: 10, fontSize: 13 }} data-testid="legacy-list-notice">
            <p style={{ margin: "0 0 8px" }}>
              This question shows <strong>{q.settings.listCount ?? 3} numbered boxes</strong> (an older layout) that share one
              Required setting. Make them separate fields to label each one and choose Required or Optional per field.
            </p>
            <button className="btn small primary" data-testid="convert-legacy-fields" disabled={frozen}
              title={frozen ? "Not while this survey has live responses — the stored answers would change shape" : undefined}
              onClick={() => {
                const n = Math.max(1, q.settings.listCount ?? 3);
                const ft = (fieldTypes[0]?.value ?? (q.type === "numeric_list" ? "number" : "text")) as never;
                const nextSettings = { ...q.settings } as Record<string, unknown>;
                delete nextSettings.listCount;
                patch({
                  settings: nextSettings as Question["settings"],
                  rows: Array.from({ length: n }, (_, i) => ({
                    id: uid("row"), code: `f${i + 1}`, label: `Item ${i + 1}`, flags: [], fieldType: ft,
                    validation: [], required: false,
                  })) as never,
                });
              }}>
              Make {q.settings.listCount ?? 3} separate fields
            </button>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 13 }} data-testid="fields-empty">No fields yet — add the first one below.</p>
        )
      )}
      {rows.map((r, i) => {
        const ft = r.fieldType ?? (q.type === "numeric_list" ? "number" : "text");
        const isNum = numericTypes.includes(ft);
        const boundMin = isNum ? "min_value" : "min_length";
        const boundMax = isNum ? "max_value" : "max_length";
        return (
          <div key={i} className="card" style={{ padding: 10 }}>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <input className="input code-input" value={String(r.code)} data-testid="field-row-code"
                disabled={frozen}
                title={frozen
                  ? "Codes are frozen once this survey has live responses — moving a code would rewrite what a respondent said"
                  : "row code / variable suffix"}
                onChange={(e) => setRow(i, { code: e.target.value })}
                onFocus={(e) => { codeAtFocus.current = e.currentTarget.value; }}
                onBlur={commitCode}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
              <InlineRichText className="grow" placeholder="Field label, e.g. Email Address" testId="field-label" pasteField="title"
                value={r.label} onChange={(label) => setRow(i, { label })} />
              {fieldSpec?.range ? (
                /* a Date/Time Range: its ends take the Range type set once, below */
                <span className="chip" style={{ width: 150, textAlign: "center" }} data-testid={`field-type-range-${i}`}
                  title="Set by Range type, for both ends">{ft === "time" ? "Time" : "Date"} — from Range type</span>
              ) : fieldTypes.length === 1 && fieldTypes[0].value === ft ? (
                /* one type and it is this one: a fixed fact, not a choice (Name: "Short Text – Fixed") */
                <span className="chip" style={{ width: 150, textAlign: "center" }} data-testid={`field-type-fixed-${i}`}
                  title="This question type always uses this field type">{fieldTypes[0].label} — fixed</span>
              ) : (
              <select className="select" style={{ width: 150 }} value={ft} data-testid={`field-type-${i}`}
                onChange={(e) => setType(i, e.target.value as any)}>
                {/* an already-set type stays listed even if this variant would
                    not offer it, so a question authored earlier is never
                    silently re-typed by opening its editor */}
                {(fieldTypes.some((t) => t.value === ft) ? fieldTypes : [...fieldTypes, { value: ft as never, label: ft }])
                  .map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              )}
              {/* Required / Optional, per field (07-10 review, Suraj #3) — a two-state switch that says which it is */}
              <button type="button" role="switch" aria-checked={!!r.required}
                className={`req-toggle${r.required ? " on" : ""}`} data-testid={`field-required-${i}`}
                title={r.required ? "Required — the respondent must fill this field. Click to make it optional."
                  : q.required && !rows.some((x) => x.required)
                    ? "Optional on its own — but the question is Required and no field is singled out, so every field is required. Click to require just the fields you choose."
                    : "Optional. Click to make this field required."}
                onClick={() => setRow(i, { required: !r.required })}>
                {r.required ? "Required" : "Optional"}
              </button>
              <button className="btn small" onClick={() => move(i, -1)}>↑</button>
              <button className="btn small" onClick={() => move(i, 1)}>↓</button>
              {/* a from–to pair has two ends; removing one leaves a range that
                  is not one, so the control is not offered */}
              {!fieldsFixed && (
                <button className="btn small danger"
                  onClick={() => patch({ rows: rows.filter((_, j) => j !== i) })}>×</button>
              )}
            </div>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }}>
              {/* a range end shows its format, not a placeholder — the Date/Time Format setting decides it (October 2026 review) */}
              {!fieldSpec?.range && (
              <input className="input" style={{ width: 200 }} placeholder="placeholder text"
                value={r.placeholder ?? ""}
                onChange={(e) => setRow(i, { placeholder: e.target.value || undefined })} />
              )}
              {/* DEFAULT / PIPED VALUE of this field (A63): static or {{Q1}}, filled in when the question is first shown */}
              {!fieldSpec?.range && (
                <span className="row" style={{ gap: 4, alignItems: "center", fontSize: 12.5 }}>
                  <span className="muted">default</span>
                  <DefaultValueBox compact def={fieldsDef} q={q} accept={isNum ? "number" : "text"} label="Default / piped value"
                    testId={`default-field-${String(r.code)}`}
                    value={r.defaultValue}
                    onChange={(next) => setRow(i, { defaultValue: next })} />
                </span>
              )}
              {/* a field that appears only when an earlier answer says so — the
                  runtime already honours row.visibleIf live; this is where it
                  gets set (the Conditional Form variant is built on it) */}
              <button className={`btn small ${!isEmptyConditionTree(r.visibleIf) ? "has-logic" : ""}`}
                data-testid={`field-showwhen-${i}`}
                title="Show this field only when a condition holds"
                onClick={() => setCondOpen(condOpen === i ? null : i)}>
                {!isEmptyConditionTree(r.visibleIf) ? "⑂ shown when…" : "⑂ show when"}
              </button>
              {BOUNDED.includes(ft) && (<>
              <label className="row" style={{ gap: 4, fontSize: 13 }}>
                {isNum ? "min value" : "min length"}
                <input className="input" style={{ width: 76 }} type="number" data-testid={`field-min-${i}`}
                  value={String(getBound(r, boundMin))}
                  onChange={(e) => setBound(i, boundMin, e.target.value)} />
              </label>
              <label className="row" style={{ gap: 4, fontSize: 13 }}>
                {isNum ? "max value" : "max length"}
                <input className="input" style={{ width: 76 }} type="number" data-testid={`field-max-${i}`}
                  value={String(getBound(r, boundMax))}
                  onChange={(e) => setBound(i, boundMax, e.target.value)} />
              </label>
              </>)}
              {isNum && (
                /*
                 * TEXT BESIDE THIS FIELD'S BOX (October 2026 review, Numeric
                 * List): "Amount: [ 100 ] USD", "Price: ₹ [ 500 ]" — per field,
                 * left or right. The box's width is not a setting: the
                 * runtime sizes it from this field's bounds and decimals.
                 */
                <>
                  <label className="row" style={{ gap: 4, fontSize: 13 }}>
                    <span className="muted">text beside</span>
                    <input className="input" style={{ width: 110 }} data-testid={`field-affix-${i}`} placeholder="kg, USD, ₹…"
                      value={String((r.meta as Record<string, unknown> | undefined)?.affixText ?? "")}
                      onChange={(e) => {
                        const meta = { ...((r.meta as Record<string, unknown>) ?? {}) };
                        if (e.target.value) meta.affixText = e.target.value; else { delete meta.affixText; delete meta.affixSide; }
                        setRow(i, { meta });
                      }} />
                  </label>
                  {Boolean((r.meta as Record<string, unknown> | undefined)?.affixText) && (
                    <select className="select" style={{ width: 92 }} data-testid={`field-affix-side-${i}`}
                      value={(r.meta as Record<string, unknown> | undefined)?.affixSide === "left" ? "left" : "right"}
                      onChange={(e) => setRow(i, { meta: { ...((r.meta as Record<string, unknown>) ?? {}), affixSide: e.target.value === "left" ? "left" : "right" } })}>
                      <option value="left">left</option>
                      <option value="right">right</option>
                    </select>
                  )}
                </>
              )}
              {ft === "phone" && (
                /*
                 * PHONE COUNTRY, PER FIELD. Set here, the number is validated
                 * against that country and the respondent sees no country
                 * picker; left on "respondent chooses", they pick their dialing
                 * code from a list and the number is checked against it.
                 */
                <label className="row" style={{ gap: 4, fontSize: 13 }}>
                  phone country
                  <select className="select" style={{ width: 230 }} data-testid={`field-phone-country-${i}`}
                    value={String(r.meta?.phoneCountry ?? "")}
                    onChange={(e) => setRow(i, { meta: { ...(r.meta ?? {}), phoneCountry: e.target.value || undefined } })}>
                    <option value="">any country (plain box, loose check)</option>
                    <option value="pick">respondent chooses from the country-code list</option>
                    {PHONE_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.name} (+{f.dial}) — validated</option>)}
                  </select>
                </label>
              )}
            </div>
            {condOpen === i && (
              <div style={{ marginTop: 8 }} data-testid={`field-showwhen-editor-${i}`}>
                <OptionalCondition label={`Show “${r.label || r.code}” when`}
                  hint="Leave empty to always show this field."
                  workspace={{ title: "Row display logic", subject: `${q.code} · ${r.label || r.code}`, description: `Show the row “${r.label || r.code}” only when the following condition is met:` }}
                  value={r.visibleIf}
                  onChange={(c) => setRow(i, { visibleIf: c })} />
              </div>
            )}
          </div>
        );
      })}
      <div className="row" style={{ flexWrap: "wrap" }}>
        {!fieldsFixed && (
        <button className="btn small" data-testid="add-field" onClick={() =>
          patch({
            rows: [...rows, {
              id: uid("row"),
              code: `f${rows.length + 1}`, label: `Field ${rows.length + 1}`, flags: [],
              fieldType: (fieldTypes[0]?.value ?? (q.type === "numeric_list" ? "number" : "text")),
              validation: [], required: false,
            } as any],
          })}>
          + field
        </button>
        )}
        {fieldSpec?.sections?.includes("address") && (
          <button className="btn small" data-testid="add-address-section" onClick={addAddressSection}
            title="Adds Street Address, City, State / Region and ZIP / Postal Code">
            + Address section
          </button>
        )}
      </div>
      {rows.length > 0 && q.required && !rows.some((x) => x.required) && (
        <p className="muted" style={{ fontSize: 12.5, margin: "6px 0 0" }} data-testid="fields-all-required-hint">
          The question is Required and no field is marked Required, so respondents must fill every field.
          Mark the fields that matter as Required to make the others optional.
        </p>
      )}
    </>
  );
}

/**
 * WHAT HAPPENED TO THE EDIT, AT THE EDIT (07-10 review). The foot of the open
 * question said "Changes save automatically." in every state — including
 * while a save had been refused and the header said "Not saved", which the
 * review highlighted. It now says what the save is doing, from the same
 * state the header reads, so the two can never disagree.
 */
/** A question's type by its name — "Rating Matrix (1–5)", not "rating". */
export function variantLabelOf(q: Question): string {
  const v = resolveVariant(q.variant ?? undefined);
  if (v) return v.name;
  return questionTypeRegistry.get(q.type)?.label ?? q.type;
}

/** "3 rows × 5 columns", "4 options", "3 fields" — what the card is made of. */
export function structureOf(q: Question): string {
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  if (q.type === "text_list" || q.type === "numeric_list" || q.type === "repeating_group") return q.rows.length ? n(q.rows.length, "field") : "";
  if (q.type.startsWith("matrix") || q.type === "composite" || q.type === "custom_table") {
    const cols = q.type === "composite" || q.type === "custom_table" ? q.columns.length : q.options.length;
    return [q.rows.length ? n(q.rows.length, "row") : "", cols ? n(cols, "column") : ""].filter(Boolean).join(" × ");
  }
  return q.options.length ? n(q.options.length, "option") : "";
}

export function SaveHint() {
  const s = useStudio();
  const st = s.saveState;
  const [label, tone] = ((): [string, "" | "ok" | "busy" | "err"] => {
    if (s.surveyDbId === "sandbox" && (st.kind === "dirty" || st.kind === "clean")) return ["Sandbox — edits stay on this page", ""];
    switch (st.kind) {
      case "saving": return ["Saving…", "busy"];
      case "dirty": return ["Unsaved changes — saving shortly", "busy"];
      case "saved": return ["✓ All changes saved", "ok"];
      case "clean": return [st.savedAt ? "✓ All changes saved" : "Changes save automatically", st.savedAt ? "ok" : ""];
      case "conflict": case "lock_lost": case "signed_out": case "error":
        return ["Not saved — see the save status at the top", "err"];
      case "unavailable": return ["Autosave unavailable — use Save version", "err"];
      default: return ["Changes save automatically", ""];
    }
  })();
  return (
    <span className={`save-hint ${tone}`} data-testid="question-save-hint" data-state={st.kind} aria-live="polite">{label}</span>
  );
}

export function QuestionEditor({ q }: { q: Question }) {
  const s = useStudio();
  const mode = useCanvas()?.mode ?? "standard";
  const pendingResequenceNote = React.useRef<number | null>(null);
  /* what a hand-edited code did to the rest of the survey — said once the edit has landed, like the re-sequence note */
  const pendingRecodeNote = React.useRef<{ msg: string; kind: "ok" | "err" } | null>(null);
  React.useEffect(() => {
    const n = pendingResequenceNote.current;
    if (n != null) {
      pendingResequenceNote.current = null;
      s.toast(n > 0 ? `Codes re-sequenced — ${n} logic reference${n === 1 ? "" : "s"} updated` : "Codes re-sequenced");
    }
    const r = pendingRecodeNote.current;
    if (r) { pendingRecodeNote.current = null; s.toast(r.msg, r.kind); }
  });
  const plugin = questionTypeRegistry.get(q.type);
  const feats = plugin?.features ?? {};
  // capability-driven configuration: a variant narrows what the editor shows;
  // legacy questions (no variant) keep the base-type behaviour untouched.
  const variantDef = resolveVariant(q.variant);
  const has = (c: string) =>
    variantDef ? variantDef.capabilities.includes(c as any) : true;
  /*
   * A control that cannot take effect is worse than a missing one: the
   * programmer believes they have made a setting. `has()` alone was not
   * enough for the Layout control on two counts — it answers `true` for any
   * question with no variant at all (so a legacy dropdown got the control),
   * and several variants declare `layout_columns` while their renderer never
   * reads it (Multi-Select Dropdown, Multi-Item Carousel). The renderer
   * package owns the list, because the renderer is what decides.
   */
  const showLayout = has("layout_columns") && honoursColumns(variantDef?.renderer, q.type);
  /*
   * MIN/MAX IS A SCALE CONTROL, NOT A UNIVERSAL ONE.
   *
   * `features.numericBounds` is true for every `allocation` question, so
   * Slider Allocation and Drag Allocation offered a per-item Min and Max
   * beside their sum target — and the two contradict: "if there are 5
   * sliders with a total allocation of 1000, and we set the Max validation to
   * 100, the respondent would not be able to reach the required total of
   * 1000". The variant's capability list already said these questions have no
   * numeric bounds; the editor now asks it before drawing the control, so an
   * impossible configuration can no longer be authored. The sum target and
   * its unit still show — that IS the constraint for an allocation.
   */
  const builder = variantDef?.builder ?? {};
  /* the option list's heading follows a setting (`builder.optionsBySetting` — Swipe to Rate / Rank / Categorize) */
  const bySetting = builder.optionsBySetting;
  const settingValue = bySetting ? String((q.settings as Record<string, unknown>)[bySetting.key] ?? Object.keys(bySetting.label)[0] ?? "") : "";
  const optionsHiddenBySetting = !!bySetting?.hide?.includes(settingValue);
  const optionsLabelBySetting = bySetting?.label[settingValue];
  const optionsHintBySetting = bySetting?.hint?.[settingValue];
  const showBounds = feats.numericBounds && has("numeric_bounds") && !builder.hide?.includes("bounds");
  /*
   * Which number controls this question gets — see the NUMBER CONTROLS block
   * below. `numberInput` on the variant decides; no variant at all keeps the
   * full legacy set on a numeric question; a value already stored keeps its
   * control even where the policy no longer offers it, so nothing becomes
   * uneditable.
   */
  const numberControls = (() => {
    if (q.type !== "numeric") return { any: false } as { any: boolean; format?: boolean; sign?: boolean; unit?: boolean; stepper?: boolean; symbol?: "choose" | "fixed" };
    const ni = variantDef?.numberInput;
    if (!variantDef) return { any: true, unit: true, stepper: true, symbol: "choose" as const };
    if (!ni) return { any: false };
    const st = q.settings;
    const c = {
      format: !!ni.format,
      sign: !!ni.sign || (st.numberSign != null && st.numberSign !== "any"),
      unit: !!ni.unit || !!st.unitLabel,
      stepper: !!ni.stepper || !!st.stepper,
      symbol: ni.symbol ?? ((st.currencyCode || st.currencySymbol) ? "choose" as const : undefined),
    };
    return { any: c.format || c.sign || c.unit || c.stepper || !!c.symbol, ...c };
  })();
  const wholeOnly = q.validation.some((r) => r.kind === "integer") || q.settings.decimalPlaces === 0;
  /*
   * "Instead of using generic labels such as Minimum and Maximum, use labels
   * that clearly relate to the star-rating functionality: Minimum Stars,
   * Maximum Stars." The range means a count of symbols for the symbol
   * renderers and a value everywhere else.
   */
  const boundsLabels: [string, string] =
    variantDef?.renderer === "starmatrix" || variantDef?.renderer === "stars"
      ? ["Minimum stars", "Maximum stars"]
      : variantDef?.renderer === "emoji"
        ? ["Minimum faces", "Maximum faces"]
        /* a Duration stores seconds, and its bounds are seconds too (QT-12) */
        : variantDef?.renderer === "duration"
          ? ["Min (seconds)", "Max (seconds)"]
          : ["Min", "Max"];
  /* what this variant's scale may be, and what it will actually be drawn as */
  const scaleLimit = variantDef?.scale;
  const scaleShown = effectiveScale(q, { min: scaleLimit?.min ?? 0, max: scaleLimit?.max ?? 10 });
  const scaleOut = !!scaleLimit && scaleShown.clamped;
  /*
   * Which pair of end-label settings this question's renderer reads. The NPS
   * button row and the emoji row read `npsLeftLabel`/`npsRightLabel`; the
   * slider reads `sliderLeftLabel`/`sliderRightLabel`. Stars and hearts draw
   * no labels at all, so there is nothing to offer for them.
   */
  /** all-numeric codes that no longer ascend — a list that has been reordered */
  const outOfOrderCodes = React.useMemo(() => {
    const ns = q.options.map((o) => Number(o.code));
    if (ns.length < 2 || ns.some((n) => !Number.isFinite(n))) return false;
    return ns.some((n, i) => i > 0 && n < ns[i - 1]);
  }, [q.options]);
  /*
   * The points a scale actually has, for the per-point label editor. Taken
   * from the effective scale rather than the raw settings, so a range the
   * variant does not allow cannot produce labels for points nobody will see.
   */
  const scalePoints = React.useMemo(() => {
    if (q.type !== "nps" && variantDef?.renderer !== "emoji") return [] as number[];
    const { min, max } = scaleShown;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return [] as number[];
    return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  }, [q.type, variantDef?.renderer, scaleShown.min, scaleShown.max]);
  const pointLabelCount = Object.keys(q.settings.scalePointLabels ?? {}).length;
  /** does this question carry a validation rule of this kind? */
  const hasRule = (kind: string) => q.validation.some((r) => r.kind === kind);
  const scaleLabelKeys: readonly [string, string] | null =
    q.type === "nps" || variantDef?.renderer === "emoji"
      ? ["npsLeftLabel", "npsRightLabel"] as const
      : q.type === "slider"
        ? ["sliderLeftLabel", "sliderRightLabel"] as const
        : null;
  const patch = (p: Partial<Question>) =>
    s.update((d) => {
      const i = d.questions.findIndex((x) => x.id === q.id);
      if (i >= 0) d.questions[i] = { ...d.questions[i], ...p } as Question;
    });
  const patchSettings = (p: Partial<Question["settings"]>) =>
    patch({ settings: { ...q.settings, ...p } });

  /**
   * After a deletion, re-sequence this list's codes to 1..N and repoint every
   * reference to them — conditions, list rules, pipeline sources,
   * randomization groups, quota cells and matrix row pipes — in the same edit.
   * Skipped entirely once the survey has responses, because stored answers are
   * keyed by the old codes and cannot be rewritten, and skipped for lists that
   * use meaningful (non-numeric) codes.
   */
  const resequence = (scope: "options" | "rows") => {
    if (s.codesFrozen) return;
    s.update((d) => {
      const r = resequenceQuestionCodes(d, q.id, scope);
      if (Object.keys(r.mapping).length === 0) return;
      Object.assign(d, r.def);
      pendingResequenceNote.current = r.referencesUpdated;
    });
  };

  /**
   * A CODE TYPED BY HAND RETARGETS EVERYTHING THAT NAMED IT (LOGIC-01).
   *
   * The code input writes each keystroke into the option; this runs when the
   * field is left, with the code it held before, and repoints every
   * reference through the engine's one recode path — display and skip logic,
   * quota cells, masks, punches, randomisation groups, grid cells, row pipes
   * — exactly as the Intelligent-Mode `update_option` action does. A rule
   * that read "show when Q1 = 2" used to keep reading 2 after Blue became
   * 20, and the question it guarded silently stopped appearing.
   */
  const recode = (scope: "options" | "rows", from: string, to: string) => {
    if (s.codesFrozen || from === to) return;
    s.update((d) => {
      const r = scope === "options" ? recodeOptionCode(d, q.id, from, to) : recodeRowCode(d, q.id, from, to);
      if (r.problem) { pendingRecodeNote.current = { msg: `Code ${from} → ${to}: ${r.problem} — logic still refers to ${from}`, kind: "err" }; return; }
      Object.assign(d, r.def);
      const what = scope === "options" ? "Option" : "Row";
      const review = r.needsReview.length ? `; check calculation${r.needsReview.length === 1 ? "" : "s"} ${r.needsReview.map((c) => c.label).join(", ")}` : "";
      pendingRecodeNote.current = { msg: `${what} code ${from} → ${to} — ${r.updated} reference${r.updated === 1 ? "" : "s"} updated${review}`, kind: "ok" };
    });
  };

  /**
   * A QUESTION CODE TYPED BY HAND REPOINTS THE TEXT THAT SPELLED IT (LOGIC-02).
   *
   * The input writes each keystroke into the question; this runs when the field
   * is left, with the code it held on focus. Pipes (`{{Q1.label}}`),
   * `{{expr:…}}`, calculations, rule expressions and named expressions that
   * used the old code are rewritten in the same edit — what was rewritten is
   * said in a toast. A code another question, variable, calculation or embedded
   * field already answers to is refused and the old code restored, because a
   * rule naming it would become ambiguous.
   */
  const codeAtFocus = React.useRef<string | null>(null);
  const commitQuestionCode = (to: string) => {
    const from = codeAtFocus.current;
    codeAtFocus.current = null;
    if (from == null || from === to) return;
    s.update((d) => {
      const r = renameQuestionCode(d, from, to);
      if (r.problem) {
        const i = d.questions.findIndex((x) => x.id === q.id);
        if (i >= 0) d.questions[i] = { ...d.questions[i], code: from } as Question;
        pendingRecodeNote.current = { msg: `Code ${from} → ${to || "(empty)"}: ${r.problem} — the code stays ${from}`, kind: "err" };
        return;
      }
      Object.assign(d, r.def);
      const review = r.needsReview.length ? `; check ${r.needsReview.join(", ")}` : "";
      const done = r.rewritten.length
        ? `${r.rewritten.length} reference${r.rewritten.length === 1 ? "" : "s"} rewritten (${r.rewritten.slice(0, 3).join("; ")}${r.rewritten.length > 3 ? "; …" : ""})`
        : "nothing else needed rewriting";
      pendingRecodeNote.current = { msg: `Question code ${from} → ${to} — ${done}${review}`, kind: "ok" };
      /*
       * AUTOMATIC CODES (2026-11-13): in a block that numbers itself, a retyped code is the pattern being changed —
       * S1 → Q1 on the first question renames the run (Q1, Q2, Q3 …); any other code falls back into sequence.
       */
      const block = listBlocks(d.flow as any[]).find((b) => b.pages.some((p) => p.node.questionIds.includes(q.id)));
      if (block && (block.node as any).autoCode === true && !s.codesFrozen) {
        const was = codePrefix(from), now = codePrefix(to);
        const auto = applyBlockAutoCodes(d as never, block.id, was && now && was !== now ? { adoptPrefix: was } : {});
        if (auto.changes.length) {
          Object.assign(d, auto.def);
          pendingRecodeNote.current = { msg: `Question code ${from} → ${to}; ${auto.changes.length} code${auto.changes.length === 1 ? "" : "s"} in this block renumbered to follow (${auto.changes.slice(0, 4).map((c) => `${c.from} → ${c.to}`).join(", ")}${auto.changes.length > 4 ? ", …" : ""})`, kind: "ok" };
        }
      }
    });
  };

  /*
   * THE LAYOUT CONTROL — beside the option list normally, or its own block
   * after the variant's settings (`builder.layoutLast`), where the review
   * wanted it for a bucket sort: "Question → Rows/Items → Buckets → Bucket
   * rules → Layout → Validation".
   */
  const layoutControl = (

            /*
             * THE MOST-REPORTED BUG IN THE SEPTEMBER REVIEW, and it was this
             * control rather than any renderer. Picking "1 column" wrote
             * `undefined`, which every renderer reads as "the author has not
             * chosen" and answers with its own default — 2 for cards, 3 for
             * rich cards, 4 for icons, as-many-as-fit for image grids. So 2,
             * 3 and 4 worked and 1 did nothing, on eleven variants.
             *
             * "Not chosen" is now a value the control can show ("auto"), so 1
             * can be stored as 1 and mean it. Questions authored before this
             * still hold `undefined` and still render exactly as they did —
             * the fix changes what the editor can say, not what any existing
             * survey looks like.
             */
            <label className="f" style={{ marginBottom: 0, width: 175 }}><span>Layout</span>
              <select className="select" data-testid="layout-columns"
                value={q.settings.optionOrientation === "horizontal" ? "horizontal" : String(layoutColumns(q, variantDef?.renderer))}
                onChange={(e) => {
                  /*
                   * ONE CONTROL, NOT TWO. The review asked for a
                   * Horizontal / Vertical choice on Radio and Button Select;
                   * that is the same question as "how many columns", so it
                   * lives in the same list. Choosing one clears the other,
                   * because "horizontal" and "3 columns" together is a
                   * contradiction the renderer would have to guess at — and a
                   * setting that is guessed at is the next report.
                   */
                  const v = e.target.value;
                  if (v === "horizontal") patchSettings({ optionOrientation: "horizontal", columnsLayout: undefined });
                  else patchSettings({ optionOrientation: undefined, columnsLayout: Number(v) });
                }}>
                {/*
                  * NO "AUTO (FIT WIDTH)" (October 2026 review). The control
                  * shows the number of columns the question is drawn with —
                  * 1 for a new question — read from the engine's
                  * `layoutColumns`, the same function every renderer uses.
                  */}
                {Array.from({ length: MAX_LAYOUT_COLUMNS }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>{n} column{n === 1 ? "" : "s"}{n === 1 ? " (default)" : ""}</option>
                ))}
                {/* offered only where a row is a thing this renderer can draw */}
                {honoursOrientation(variantDef?.renderer, q.type) && <option value="horizontal">horizontal row</option>}
              </select></label>
  );
  /* the rows editor — drawn above the options when the variant sorts rows INTO them (see `builder.rowsFirst`) */
  const rowsSection = (
    feats.rows && !builder.hide?.includes("rows") && q.type !== "numeric_list" && q.type !== "text_list" && q.type !== "repeating_group" && (
        <>
          <h3 className="sec" data-testid="rows-heading">{builder.rowsLabel ?? "Rows"}</h3>
          {builder.rowsHint && <p className="muted" style={{ fontSize: 12.5, marginTop: -6 }} data-testid="rows-hint">{builder.rowsHint}</p>}
          <OptionRows enableLogic questionId={q.id}
            addLabel={builder.rowsAddLabel}
            flagChoices={allowedRowFlagsFor(q.type, q.variant)}
            onAfterDelete={() => resequence("rows")}
            onCodeCommit={(from, to) => recode("rows", from, to)}
            /* a row's picture lives in `meta.image` (Image Categorization) — edited with the same upload / choose control an option's image uses */
            showImage={!!builder.rowsImages}
            def={s.def} question={q}
            /*
             * DEFAULT / PIPED VALUE per open field of a row (A63): a Text /
             * Numeric Matrix row's cell, each text or numeric column of a
             * composite grid, and the row's "Other — specify" box.
             */
            openFields={(o) => {
              const out: OpenFieldSpec[] = [];
              if (q.type === "matrix_text") out.push({ key: "defaultValue", label: "Default / piped value", accept: "text" });
              if (q.type === "matrix_numeric") out.push({ key: "defaultValue", label: "Default / piped value", accept: "number" });
              if (q.type === "composite" || q.type === "custom_table") {
                for (const c of q.columns ?? []) {
                  if (c.expression) continue;
                  if (["text", "longtext"].includes(String(c.responseType))) out.push({ key: `cell:${c.id}`, label: `${markupToText(c.label) || c.id} default`, accept: "text" });
                  else if (["numeric", "slider"].includes(String(c.responseType))) out.push({ key: `cell:${c.id}`, label: `${markupToText(c.label) || c.id} default`, accept: "number" });
                }
              }
              if ((o.flags ?? []).includes("other_specify")) out.push({ key: "otherDefault", label: "Other box default", accept: "text" });
              return out;
            }}
            options={q.rows.map((r) => ({
              code: r.code, label: r.label, flags: r.flags ?? [],
              logic: r.logic, visibleIf: r.visibleIf,
              defaultValue: r.defaultValue, otherDefault: r.otherDefault, cellDefaults: r.cellDefaults,
              ...(builder.rowsImages && typeof r.meta?.image === "string" ? { imageUrl: r.meta.image } : {}),
            }))}
            onChange={(rows) =>
              patch({
                rows: rows.map((r, i) => {
                  // match by position, not by code: a code edit would otherwise
                  // lose the row's validation and field settings
                  const prev = q.rows[i];
                  const extras = r as Option & { cellDefaults?: Record<string, unknown> };
                  return {
                    ...prev,
                    validation: prev?.validation ?? [],
                    required: prev?.required ?? false,
                    code: r.code, label: r.label,
                    // flags used to be hard-reset to [] here, silently wiping
                    // any anchoring the row carried
                    flags: r.flags ?? [],
                    logic: r.logic, visibleIf: r.visibleIf,
                    defaultValue: r.defaultValue, otherDefault: r.otherDefault, cellDefaults: extras.cellDefaults,
                    ...(builder.rowsImages ? { meta: { ...(prev?.meta ?? {}), image: r.imageUrl || undefined } } : {}),
                  };
                }),
              })} />
          <p className="muted" style={{ fontSize: 12.5, marginTop: -2 }}>
            Row flags anchor a statement to the top or bottom of the grid — anchored rows
            are never moved by row randomization (Properties → Randomization → scope “rows”).
          </p>
          {q.carryForward?.into === "rows" && <CarriedOptionsPanel def={s.def as never} q={q} patch={patch} />}
          {q.carryForward?.into === "rows" && (
            <p className="muted" style={{ fontSize: 13 }}>
              Rows are carried forward from {s.def.questions.find((x) => x.id === q.carryForward?.sourceQuestionId)?.code ?? "?"} —
              static rows above are {q.carryForward.keepOwn ? "appended" : "ignored"}.
            </p>
          )}
        </>
      )
  );
  return (
    <div>
      {/* Two views of ONE question, inside the editor the programmer already
          has open. Switching changes what is drawn in this card and nothing
          else — no navigation, no reload, and no second copy of the question:
          both views mutate the same definition through the same store. */}
      <QuestionViewSwitch q={q} />
      {mode === "live" ? <LiveView q={q} /> : (
      <>
      <div className="row" style={{ marginBottom: 12 }}>
        <label className="f" style={{ width: 90, marginBottom: 0 }}><span>Code</span>
          <input className="input mono" value={q.code} data-testid="question-code"
            onChange={(e) => patch({ code: e.target.value })}
            /* the text that spelled the old code follows it once the edit is done — see commitQuestionCode */
            onFocus={(e) => { codeAtFocus.current = e.currentTarget.value; }}
            onBlur={(e) => commitQuestionCode(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} /></label>
        <label className="f grow" style={{ marginBottom: 0 }}><span>Variable name</span>
          {/*
            * Renames through the safe path (§44 phase 3), so every rule, pipe
            * and expression that names this variable follows it. This used to
            * be a raw patch, which left them all pointing at the old name.
            */}
          <VariableNameInput name={q.variableName} testId="question-variable-name" /></label>
        <VariantSwitcher q={q} />
      </div>

      <label className="f"><span>{q.type === "html"
        ? <>Content HTML — drawn exactly as written: markup, its own CSS, and piping ({"{{Q1}}"})</>
        : <>Question text — rich text, HTML with its own CSS, and piping ({"{{Q1}}"}) supported</>}</span></label>
      {/*
        * THE ONE EDITOR FOR WHAT THE QUESTION SAYS (October 2026 review). A
        * Text / HTML block's content is written here too — the separate
        * "HTML content" box is gone, and its older contents were moved into
        * the text on load (`normalizeQuestionContent`). A `<style>` written
        * with the markup is kept and scoped to this question.
        */}
      {/*
        * …and for a Text / HTML block it opens on the HTML tab (07-10 review,
        * Oweas #2: "<b>Welcome to our survey</b> displays as code"). One
        * field, as the 06-10 brief required — the block's content IS its
        * text — but HTML-first, because markup is what this block is for.
        * Visual stays one click away, and HTML typed into it by mistake is
        * offered back as markup (`typedMarkup`).
        */}
      <RichTextEditor key={`qtext_${q.id}_${q.type === "html" ? "h" : "t"}`} value={q.text} autoFocusId={`qtext_${q.id}`} questionId={q.id} mediaPlacement
        onPasteQuestions={(blocks) => {
          /*
           * SEVERAL QUESTIONS PASTED INTO ONE (2026-11-17, engine insertPastedQuestions). The first fills this
           * question, the others are added after it in order, each with its options and its notes — one undo step.
           */
          let res: ReturnType<typeof insertPastedQuestions> | null = null;
          const undoDepth = s.undoDepth;
          s.labelNextEdit(`paste ${blocks.length} questions`);
          s.update((d) => {
            res = insertPastedQuestions(d, q.id, blocks, (kind, cur) =>
              createFromVariant(variantRegistry.get(kind === "open" ? "text.single_line" : kind === "multi" ? "multi_select.checkbox" : "single_select.radio")!, nextQuestionNaming(cur)));
          });
          const done = res as ReturnType<typeof insertPastedQuestions> | null;
          if (!done || !done.questionIds.length) return false;
          s.notePaste({ applied: done.applied, review: done.review.map((x) => x.raw), questions: done.questionIds.length, undoDepth });
          return true;
        }}
        keepStyles allowFrames={q.type === "html"} markup={q.type === "html"}
        onChange={(html) => patch({ text: html })}
        placeholder="e.g. Earlier you selected {{Q1}}. Why did you choose {{Q1.first}}?" />
      {/*
        * A Text / HTML block takes no answer and draws no instruction — the
        * Instruction box and Required were two more text boxes on it that
        * did nothing (07-10 review, Oweas #2, "remove unnecessary question
        * text box"). An instruction already written on one is kept, shown,
        * and can be moved into the content in one click.
        */}
      {q.type === "html" ? (
        stripHtmlText(q.instruction ?? "").trim() ? (
          <div className="alert warning" data-testid="html-instruction-orphan" style={{ marginBottom: 10 }}>
            <span>This block has an instruction, which a Text / HTML block does not show: “{stripHtmlText(q.instruction ?? "").slice(0, 80)}”.</span>
            <button className="btn small" data-testid="html-instruction-move"
              onClick={() => patch({ text: `${q.text}${q.instruction}`, instruction: undefined })}>Move it into the content</button>
          </div>
        ) : null
      ) : (
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div className="f grow">
          <span>Instruction — formatting and piping supported</span>
          <RichTextEditor value={q.instruction ?? ""} questionId={q.id} keepStyles pasteField="instruction"
            onChange={(html) => patch({ instruction: html || undefined })}
            placeholder="e.g. Select all that apply." />
        </div>
        <label className="f" style={{ width: 120 }}><span>Required</span>
          <select className="select" value={q.required ? "1" : "0"}
            onChange={(e) => patch({ required: e.target.value === "1" })}>
            <option value="0">optional</option><option value="1">required</option>
          </select></label>
      </div>
      )}
      {/*
        * ONE PLACE FOR MEDIA (1-10-26 review). The separate "Media shown under
        * the question text" field is retired: pictures, video, audio and
        * players go in through the question text's Insert media, with their
        * own size, alignment and position. A question that already has media
        * here keeps it — drawn exactly as before — and this card offers to
        * move it into the text; the old editor stays until it is moved.
        */}
      {!MEDIA_OWNING.has(variantDef?.renderer ?? `base:${q.type}`) && questionMediaList(q).length > 0 && (
        <div className="card" data-testid="legacy-media" style={{ padding: 10, margin: "8px 0", borderStyle: "dashed" }}>
          <div className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
            <span style={{ fontSize: 13 }}>
              This question has media under its text from the older media field. Media now goes in through
              <b> Insert media</b> (🖼) in the question text, where each item has its own size, alignment and position.
            </span>
            <button type="button" className="btn small primary" data-testid="legacy-media-move"
              onClick={() => {
                const html = legacyQuestionMediaHtml(q);
                /* one edit, so one undo puts it back */
                patch({ text: `${q.text ?? ""}${html}`, settings: { ...q.settings, mediaUrl: undefined, mediaItems: undefined, mediaLayout: undefined, mediaDisplay: undefined } });
              }}>Move into the question text</button>
          </div>
          <MediaListEditor q={q} patchSettings={patchSettings}
            label="Media — shown under the question text (older field)" />
          {q.settings.mediaUrl && resolveMediaUrl(q.settings.mediaUrl).kind !== "embed" && (
            <details className="qs-details" data-testid="question-media-display" open={!!q.settings.mediaDisplay}>
              <summary>Size, fit &amp; playback</summary>
              <MediaDisplayControls
                kind={mediaKindOf(q.settings.mediaUrl)}
                value={q.settings.mediaDisplay}
                onChange={(mediaDisplay) => patchSettings({ mediaDisplay })} />
            </details>
          )}
        </div>
      )}
      {(q.options.length > 0 || q.type === "open_text" || q.type === "long_text" || q.type === "numeric") && (
        <AttentionCheckEditor q={q} patch={patch} />
      )}

      {builder.rowsFirst && rowsSection}
      {feats.options && has("options") && !builder.hide?.includes("options") && !optionsHiddenBySetting && (
        <>
          {/*
            * WHAT THIS LIST IS, IN THIS QUESTION.
            *
            * For a radio list they are Options. For a grid they are the
            * COLUMNS the respondent reads across the top, for a card sort
            * they are the piles, for a drag matrix the drop zones — and
            * calling all of them "Options" beside a Columns editor that did
            * nothing is what produced "rename Option to Column and remove the
            * existing Column field" in two separate reviews. The variant says
            * which; anything that does not say keeps the plain heading.
            */}
          <h3 className="sec" data-testid="options-heading">{optionsLabelBySetting ?? variantDef?.optionsLabel ?? "Options"}</h3>
          {/* 2026-11-13: a carry-forward question shows what it inherits — locked, grey — with this question's own controls; options added below are "own" */}
          {q.carryForward && (q.carryForward.into ?? "options") === "options" && <CarriedOptionsPanel def={s.def as never} q={q} patch={patch} />}
          {q.carryForward && (q.carryForward.into ?? "options") === "options" && <div className="flabel" style={{ margin: "4px 0" }} data-testid="own-options-label">Added in this question</div>}
          {(optionsHintBySetting ?? variantDef?.optionsHint) && (
            <p className="muted" style={{ fontSize: 12.5, marginTop: -6 }} data-testid="options-hint">
              {optionsHintBySetting ?? variantDef?.optionsHint}
            </p>
          )}
          {/*
            * A COUNT THE INTERACTION CAN ACTUALLY CARRY.
            * A Tinder card has two edges and a four-direction card has four;
            * a deck given seven answers drew the first two and silently
            * dropped the rest. The editor says so, and the option list itself
            * refuses to go outside the bound (see OptionRows `countLimit`).
            */}
          {variantDef?.optionCount && (() => {
            const { min, max, reason } = variantDef.optionCount!;
            const n = q.options.length;
            const bad = (min != null && n < min) || (max != null && n > max);
            return (
              <p className={bad ? "chip warn" : "muted"} data-testid="option-count-rule"
                style={{ fontSize: 12.5, marginTop: -4, display: "inline-block" }}>
                {min != null && max != null && min === max
                  ? `Exactly ${min} required`
                  : `${min != null ? `At least ${min}` : ""}${min != null && max != null ? ", " : ""}${max != null ? `at most ${max}` : ""}`}
                {reason ? ` — ${reason}.` : "."}
                {bad ? ` Currently ${n}.` : ""}
              </p>
            );
          })()}
          <OptionRows options={q.options} onChange={(options) => patch({ options })}
            countLimit={variantDef?.optionCount}
            onAfterDelete={() => resequence("options")}
            onCodeCommit={(from, to) => recode("options", from, to)}
            flagChoices={allowedFlagsFor(q.type)} enableLogic questionId={q.id}
            def={s.def} question={q}
            /* DEFAULT / PIPED VALUE of an option's open field (A63): a Constant Sum amount, an "Other — specify" box */
            openFields={(o) => {
              const out: OpenFieldSpec[] = [];
              if (q.type === "allocation") out.push({ key: "defaultValue", label: "Default amount", accept: "number" });
              if ((o.flags ?? []).includes("other_specify")) out.push({ key: "otherDefault", label: "Other box default", accept: "text" });
              return out;
            }}
            /*
              * `drawsOptionImages` as well as the capability. The capability
              * says the question shape can carry an image; this says the
              * renderer will actually put one on screen. A card-sort question
              * declares `images` and draws its pictures from the ROWS, so the
              * editor was accepting an image URL on every bucket, ticking it
              * green, and showing nothing — which is the "image not displayed
              * in preview" the review filed.
              */
            showImage={has("images") && drawsOptionImages(variantDef?.renderer, q.type)}
            metaFields={optionMetaFields(variantDef)} />
          <div className="row" style={{ marginTop: 10, flexWrap: "wrap" }}>
            {showLayout && !builder.layoutLast && layoutControl}
            {/*
              * The search box stopped being a surprise. It used to appear on
              * its own past twenty-five options, which the review reported as
              * a feature arriving uninvited — "if search is not an intended
              * feature for these question types, it should not be
              * automatically added based only on the number of options".
              * "automatic" is still the default, so nothing already in field
              * moves.
              */}
            {/*
              * …and only where a search box can exist. It was shown for
              * anything with options, which put it on every matrix subtype
              * and every ranking subtype: "remove the Search Box section from
              * all Grid/Matrix question types — a search box is not generally
              * required for Matrix/Grid responses", and the same again for
              * the five ranking methods. A grid draws its options as column
              * headers and a ranking draws them as draggable items; there is
              * no list to filter, and those renderers never read the setting.
              */}
            {has("options") && offersOptionSearch(variantDef?.renderer, q.type) && (
            <label className="f" style={{ marginBottom: 0, width: 190 }}><span>Search box</span>
              <select className="select" data-testid="option-search"
                value={q.settings.optionSearch ?? "auto"}
                onChange={(e) => patchSettings({ optionSearch: e.target.value === "auto" ? undefined : (e.target.value as "always" | "never") })}>
                <option value="auto">automatic (over 25 options)</option>
                <option value="always">always show</option>
                <option value="never">never show</option>
              </select></label>)}
            {has("sorting") && (
            <label className="f" style={{ marginBottom: 0, width: 170 }}><span>Sort (presentation)</span>
              <select className="select" value={q.settings.optionOrder ?? "original"}
                onChange={(e) => patchSettings({ optionOrder: e.target.value === "original" ? undefined : (e.target.value as any) })}>
                <option value="original">original order</option>
                <option value="az">alphabetical A → Z</option>
                <option value="za">alphabetical Z → A</option>
                <option value="numeric_asc">numeric ascending</option>
                <option value="numeric_desc">numeric descending</option>
              </select></label>)}
            {showLayout && q.options.length >= 10 && !q.settings.columnsLayout && (
              <button className="btn small" style={{ alignSelf: "flex-end", marginBottom: 7 }}
                title="A long single column is hard to scan"
                onClick={() => patchSettings({ columnsLayout: q.options.length >= 16 ? 4 : q.options.length >= 9 ? 3 : 2 })}>
                {q.options.length} options — use {q.options.length >= 16 ? 4 : 3} columns?
              </button>
            )}
            {/*
              * CODES OUT OF ORDER AFTER A REORDER.
              * Moving an option with ↑/↓ moves the row and keeps the code,
              * which is right — the code is the value that lands in the data
              * and is named by every condition, quota and pipe that points at
              * it, so renumbering silently would rewrite stored answers'
              * meaning. But the review saw a list running 1,2,3,4,5,7,…,12,6
              * and read it as a bug, because nothing said which of the two
              * was happening. Now it says, and offers the renumber as a
              * deliberate act — the same one a deletion already performs,
              * references and all, and frozen once responses exist.
              */}
            {!s.codesFrozen && outOfOrderCodes && (
              <button className="btn small" data-testid="resequence-options"
                style={{ alignSelf: "flex-end", marginBottom: 7 }}
                title="Codes keep their value when a row moves, because the code is what lands in the data. This renumbers them 1…N and repoints every reference."
                onClick={() => resequence("options")}>
                codes run out of order — renumber 1…{q.options.length}
              </button>
            )}
            <span className="muted" style={{ fontSize: 12.5, alignSelf: "flex-end", paddingBottom: 7 }}>
              sorting never changes the programmed order; randomization is configured in the right panel
            </span>
          </div>
          <OptionPreview q={q} />
        </>
      )}

      {!builder.rowsFirst && rowsSection}

      {/*
        * CELL COLUMNS, AND ONLY WHERE THERE ARE CELLS.
        *
        * `feats.columns` is true for every type whose name starts with
        * "matrix", so this section used to be drawn for Single-Select Matrix,
        * the swipe decks, card sort, Matching and Reaction Time — none of
        * which store cells. The September review filed that as six separate
        * bugs ("two options: Column and Option, which appear to serve the
        * same purpose", "+ Column is not adding additional columns",
        * "changing the number or settings of columns does not have any
        * effect", ×3 more). One fact underneath all of them: those questions
        * hold one value per row, so a column had nowhere to be stored and
        * nothing to draw it. The renderer package owns the answer.
        */}
      {feats.columns && readsCellColumns(variantDef?.renderer, q.type) && (
        <>
          <h3 className="sec">Columns {q.type === "composite" || q.type === "custom_table"
            ? "— each column has its own response type, variable, codes, validation" : ""}</h3>
          <ColumnEditor q={q} onChange={(columns) => patch({ columns })}
            allowedTypes={variantDef?.columnTypes} />
        </>
      )}

      {(q.type === "numeric_list" || q.type === "text_list" || q.type === "repeating_group") && !builder.hide?.includes("fields") && (
        <FieldRowsEditor q={q} patch={patch} patchSettings={patchSettings} onCodeCommit={(from, to) => recode("rows", from, to)} />
      )}

      {/*
        * A SCALE THAT IS THE VARIANT'S DEFINITION HAS NO FIELDS TO EDIT.
        * An NPS that is not 0–10 is not an NPS, so the range is shown and
        * there is nothing to change. This is the review's "remove the Min and
        * Max input fields from the NPS settings" — removed for the variants
        * whose scale is a standard, kept and bounded for the ones where the
        * range is a real choice.
        */}
      {showBounds && scaleLimit?.fixed && (
        <p className="muted" style={{ fontSize: 13 }} data-testid="scale-fixed">
          Scale fixed at {scaleLimit.min}–{scaleLimit.max} — the standard for this question type.
        </p>
      )}
      {(showBounds || feats.sum) && !scaleLimit?.fixed && (
        <div className="row">
          {showBounds && (<>
          <label className="f"><span>{boundsLabels[0]}</span>
            <input className="input" type="number" style={{ width: 90 }} data-testid="min-value"
              min={scaleLimit?.min} max={scaleLimit?.max}
              value={q.settings.minValue ?? ""}
              onChange={(e) => patchSettings({ minValue: e.target.value === "" ? undefined : Number(e.target.value) })} /></label>
          <label className="f"><span>{boundsLabels[1]}</span>
            <input className="input" type="number" style={{ width: 90 }} data-testid="max-value"
              min={scaleLimit?.min} max={scaleLimit?.max}
              value={q.settings.maxValue ?? ""}
              onChange={(e) => patchSettings({ maxValue: e.target.value === "" ? undefined : Number(e.target.value) })} /></label>
          {variantDef?.renderer === "duration" && (
            <label className="f"><span>Entered as</span>
              <select className="select" data-testid="duration-parts" value={q.settings.durationParts ?? "hms"}
                onChange={(e) => patchSettings({ durationParts: e.target.value as "hms" | "hm" | "ms" })}>
                <option value="hms">hours, minutes, seconds</option>
                <option value="hm">hours and minutes</option>
                <option value="ms">minutes and seconds</option>
              </select></label>
          )}
          </>)}
          {/*
            * The message the review asked for. `min`/`max` on a number input
            * are a hint to the spinner, not a refusal — a typed 50 still
            * lands in the setting, so the editor has to say so. Nothing here
            * rewrites the author's value: it tells them what will be drawn,
            * which is what was missing when a 1–50 heart rating showed ten
            * hearts and said nothing.
            */}
          {scaleLimit && scaleOut && (
            <span className="chip warn" data-testid="scale-out-of-range" style={{ alignSelf: "flex-end", marginBottom: 7 }}>
              This scale can only be {scaleLimit.min}–{scaleLimit.max}. It will be drawn and scored as {scaleShown.min}–{scaleShown.max}.
            </span>
          )}
          {feats.sum && (
            <>
              {/* 2026-11-13: the word beside the total — "Total" unless the programmer writes another; display only */}
              {q.type === "allocation" && (
                <label className="f"><span>Total label</span>
                  <input className="input" style={{ width: 130 }} placeholder="Total" maxLength={80} data-testid="total-label"
                    value={(q.settings as { totalLabel?: string }).totalLabel ?? ""}
                    onChange={(e) => patchSettings({ totalLabel: e.target.value || undefined } as never)} /></label>
              )}
              <label className="f"><span>Sum target</span>
                <input className="input" type="number" style={{ width: 90 }} data-testid="sum-target"
                  value={q.settings.sumTarget ?? ""}
                  onChange={(e) => patchSettings({ sumTarget: e.target.value === "" ? undefined : Number(e.target.value) })} /></label>
              {/*
                * THE UNIT TOGGLE THAT REPLACED THREE QUESTION TYPES.
                *
                * "Instead of maintaining separate question types, keep only
                * one Constant Sum question type and provide a Unit/Scale
                * toggle within it — Currency/Unit for Budget Allocation,
                * Percentage for Percentage Allocation, Points for Point
                * Allocation, Discrete/Whole Number." Budget, Percentage and
                * Point Allocation were three presets differing by this single
                * string; it is a control now, so the one question type covers
                * all four cases and the picker stops showing four of them.
                */}
              <label className="f" style={{ width: 168 }}><span>Unit / scale</span>
                <select className="select" data-testid="sum-unit"
                  value={SUM_UNIT_PRESETS.some((u) => u.value === (q.settings.sumUnit ?? ""))
                    ? (q.settings.sumUnit ?? "") : "custom"}
                  onChange={(e) => patchSettings({
                    sumUnit: e.target.value === "custom" ? (q.settings.sumUnit || " units") : (e.target.value || undefined),
                  })}>
                  {SUM_UNIT_PRESETS.map((u) => <option key={u.label} value={u.value}>{u.label}</option>)}
                  <option value="custom">custom unit…</option>
                </select></label>
              {!SUM_UNIT_PRESETS.some((u) => u.value === (q.settings.sumUnit ?? "")) && (
                <label className="f"><span>Custom unit</span>
                  <input className="input" style={{ width: 90 }} data-testid="sum-unit-custom"
                    value={q.settings.sumUnit ?? ""}
                    onChange={(e) => patchSettings({ sumUnit: e.target.value || undefined })} /></label>
              )}
            </>
          )}
        </div>
      )}

      {/*
        * SUBTYPE CONFIGURATION: the country a format is checked against, the
        * symbol beside a number, and the placeholder.
        *
        * All three are things the review asked for and none of them had an
        * editor. The country dropdowns appear where the question actually
        * carries the matching check, so they cannot be set on a question that
        * will never use them; the symbol controls follow the `currency_symbol`
        * capability; and the placeholder had no input at all on a scalar text
        * question, so it was whatever the preset seeded and could not be
        * changed without editing JSON.
        */}
      {(hasRule("phone") || hasRule("zip")) && (
        <div className="row">
          {hasRule("phone") && (
            <label className="f" style={{ minWidth: 220 }}><span>Phone number country</span>
              <select className="select" data-testid="phone-country"
                value={q.settings.phoneCountry ?? ""}
                onChange={(e) => patchSettings({ phoneCountry: e.target.value || undefined })}>
                <option value="">any country (loose check)</option>
                <option value="pick">respondent chooses from the country-code list</option>
                {PHONE_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.name} (+{f.dial})</option>)}
                {q.settings.phoneCountry && q.settings.phoneCountry !== "pick" && !hasPhoneFormat(q.settings.phoneCountry) && (
                  <option value={q.settings.phoneCountry}>{q.settings.phoneCountry} — no format known (loose check)</option>
                )}
              </select></label>
          )}
          {hasRule("zip") && (
            <label className="f" style={{ minWidth: 220 }}><span>Postal code country</span>
              <select className="select" data-testid="postal-country"
                value={q.settings.postalCountry ?? ""}
                onChange={(e) => patchSettings({ postalCountry: e.target.value || undefined })}>
                <option value="">any country (loose check)</option>
                {POSTAL_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.name}</option>)}
                {q.settings.postalCountry && !hasPostalFormat(q.settings.postalCountry) && (
                  <option value={q.settings.postalCountry}>{q.settings.postalCountry} — no format known (loose check)</option>
                )}
              </select></label>
          )}
        </div>
      )}
      {/*
        * QT-06: a country the platform has no format for used to degrade to the
        * loose check without a word — the author believed the number was being
        * checked against that country. Say so, and what applies instead.
        */}
      {hasRule("phone") && q.settings.phoneCountry && q.settings.phoneCountry !== "pick" && !hasPhoneFormat(q.settings.phoneCountry) && (
        <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 8px" }} data-testid="no-format-note-phone">
          No format known for {q.settings.phoneCountry}; a loose check applies (any number of 7 or more digits).
        </p>
      )}
      {hasRule("zip") && q.settings.postalCountry && !hasPostalFormat(q.settings.postalCountry) && (
        <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 8px" }} data-testid="no-format-note-postal">
          No format known for {q.settings.postalCountry}; a loose check applies (3 to 10 letters, digits, spaces or dashes).
        </p>
      )}

      {/*
        * NUMBER CONTROLS, PER SUBTYPE (October 2026 review).
        *
        * The stepper, the unit and the currency row were drawn for every
        * numeric question — so a Heart Rating offered a unit label, a Video
        * Rating offered − / + steppers, and Numeric Open End, Percentage and
        * Quantity all offered a currency list. The review: "Keep these
        * settings only for the Currency subtype … show subtype-specific
        * settings". The variant's `numberInput` says which controls exist;
        * a question with no variant keeps the full set it always had, and a
        * question that already carries a setting keeps the control for it.
        */}
      {/*
        * TREAT AS (audit 2026-10-16, QT-02): what the answer IS. The semantic
        * registry turns the tag into the rules and settings the meaning
        * carries — an age is a whole, non-negative number — and leaves the
        * bounds to the author. Shown for numeric and text questions; "nothing
        * in particular" stops the registry from re-tagging a question whose
        * wording looks like one of these.
        */}
      {/* open ends: what the answer is lives in Validation Rules → Content Type now (Excel item 3) */}
      {(q.type === "numeric" || q.type === "slider") && (
        <label className="f" style={{ width: 260 }}><span>Treat the answer as</span>
          <select className="select" data-testid="semantic"
            value={q.settings.semantic ?? (inferSemantic(q) ? `~${inferSemantic(q)}` : "")}
            onChange={(e) => {
              const v = e.target.value.replace(/^~/, "");
              const next = JSON.parse(JSON.stringify(q)) as Question;
              const r = applySemantic(next, (v || "none") as never);
              if (r.reason) { s.toast(r.reason, "err"); return; }
              patch({ validation: next.validation, settings: next.settings });
              if (r.added.length) s.toast(`Validated as ${SEMANTIC_SPECS[v as keyof typeof SEMANTIC_SPECS]?.label ?? v}: ${r.added.join(", ")}`);
            }}>
            <option value="">— choose —</option>
            {SEMANTICS.filter((k) => SEMANTIC_SPECS[k].types.includes(q.type)).map((k) => (
              <option key={k} value={k}>{SEMANTIC_SPECS[k].label}</option>
            ))}
            {SEMANTICS.filter((k) => SEMANTIC_SPECS[k].types.includes(q.type)).map((k) => (
              <option key={`~${k}`} value={`~${k}`} hidden>{SEMANTIC_SPECS[k].label} (suggested — click to apply)</option>
            ))}
            <option value="none">nothing in particular</option>
          </select></label>
      )}

      {numberControls.any && (
        <div className="row" data-testid="number-controls" style={{ flexWrap: "wrap" }}>
          {numberControls.format && (
            <label className="f" style={{ width: 190 }}><span>Number format</span>
              <select className="select" data-testid="number-format"
                value={wholeOnly ? "whole" : "decimal"}
                onChange={(e) => {
                  const whole = e.target.value === "whole";
                  patch({
                    validation: whole
                      ? (wholeOnly ? q.validation : [...q.validation, { kind: "integer" } as never])
                      : q.validation.filter((r) => r.kind !== "integer"),
                    settings: { ...q.settings, decimalPlaces: whole ? undefined : q.settings.decimalPlaces },
                  });
                }}>
                <option value="decimal">decimals allowed</option>
                <option value="whole">whole numbers only</option>
              </select></label>
          )}
          {numberControls.format && !wholeOnly && (
            <label className="f" style={{ width: 150 }}><span>Max decimal places</span>
              <input className="input" type="number" min={1} max={10} data-testid="decimal-places"
                placeholder="any"
                value={q.settings.decimalPlaces ?? ""}
                onChange={(e) => patchSettings({ decimalPlaces: e.target.value === "" ? undefined : Math.max(1, Math.min(10, Math.round(Number(e.target.value)))) })} /></label>
          )}
          {numberControls.sign && (
            <label className="f" style={{ width: 200 }}><span>Allowed numbers</span>
              <select className="select" data-testid="number-sign"
                value={q.settings.numberSign ?? "any"}
                onChange={(e) => patchSettings({ numberSign: e.target.value === "any" ? undefined : (e.target.value as "positive" | "negative") })}>
                <option value="any">positive and negative</option>
                <option value="positive">zero or positive only</option>
                <option value="negative">zero or negative only</option>
              </select></label>
          )}
          {numberControls.stepper && (
            <label className="row" style={{ gap: 8, fontSize: 13.5, alignSelf: "flex-end", paddingBottom: 7 }}>
              <input type="checkbox" data-testid="stepper"
                checked={!!q.settings.stepper}
                onChange={(e) => patchSettings({ stepper: e.target.checked || undefined })} />
              <span>− / + steppers <span className="muted">a counting input rather than a plain box</span></span>
            </label>
          )}
          {/*
            * CUSTOM TEXT BESIDE THE BOX, in every Numeric subtype (October
            * 2026 review): any word, unit or symbol, left or right —
            * "kg [ 50 ]", "[ 50 ] kg", "$", "%", "+". It is also Quantity's
            * unit: one field, not two (an older Unit is shown here and moved
            * into it on the first edit).
            */}
          <label className="f" style={{ width: 200 }}><span>Custom text beside the box</span>
            <input className="input" data-testid="affix-text" placeholder="kg, years, per month, $, %…"
              list="unit-suggestions"
              value={q.settings.affixText ?? q.settings.unitLabel ?? ""}
              onChange={(e) => patchSettings({ affixText: e.target.value || undefined, unitLabel: undefined,
                ...(q.settings.affixSide || !q.settings.unitLabel ? {} : { affixSide: "right" as const }) })} />
            <datalist id="unit-suggestions">
              {["items", "pieces", "boxes", "kg", "g", "litres", "ml", "metres", "km", "hours", "nights", "people", "years"].map((u) => <option key={u} value={u} />)}
            </datalist></label>
          <label className="f" style={{ width: 150 }}><span>Position</span>
            <select className="select" data-testid="affix-side"
              value={q.settings.affixSide ?? "right"}
              onChange={(e) => patchSettings({ affixSide: e.target.value === "left" ? "left" : "right" })}>
              <option value="left">left (kg [ 50 ])</option>
              <option value="right">right ([ 50 ] kg)</option>
            </select></label>
          {numberControls.stepper && q.settings.stepper && (
            <label className="f" style={{ width: 100 }}><span>Step</span>
              <input className="input" type="number" min={1} data-testid="stepper-step"
                value={q.settings.step ?? ""}
                onChange={(e) => patchSettings({ step: e.target.value === "" ? undefined : Number(e.target.value) })} /></label>
          )}
          {numberControls.symbol === "fixed" && (
            <>
              <label className="f" style={{ width: 90 }}><span>Symbol</span>
                <span className="chip" data-testid="fixed-symbol" style={{ alignSelf: "flex-start", marginTop: 6 }}>{variantDef?.numberInput?.fixedSymbol}</span></label>
              <label className="f" style={{ width: 150 }}><span>Symbol side</span>
                <select className="select" data-testid="symbol-side"
                  value={q.settings.symbolSide ?? "right"}
                  onChange={(e) => patchSettings({ symbolSide: e.target.value as "left" | "right" })}>
                  <option value="right">right (50 {variantDef?.numberInput?.fixedSymbol})</option>
                  <option value="left">left ({variantDef?.numberInput?.fixedSymbol} 50)</option>
                </select></label>
            </>
          )}
          {numberControls.symbol === "choose" && (
            <>
              <label className="f" style={{ minWidth: 200 }}><span>Currency</span>
                <select className="select" data-testid="currency-code"
                  value={q.settings.currencyCode ?? ""}
                  onChange={(e) => patchSettings({ currencyCode: e.target.value || undefined })}>
                  <option value="">none</option>
                  {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.symbol} {c.code} — {c.name}</option>)}
                </select></label>
              {/*
                * "OR TYPE A SYMBOL" IS GONE (October 2026 review): it did the
                * currency's job a second way and, when filled, hid the
                * currency chosen above in the preview. Any other text goes
                * in Custom text. A symbol an older question typed is said,
                * and can be moved there in one click.
                */}
              {q.settings.currencySymbol && (
                <span className="chip warn" data-testid="currency-symbol-legacy" style={{ alignSelf: "flex-end", marginBottom: 7 }}>
                  older typed symbol “{q.settings.currencySymbol}”{q.settings.currencyCode ? " — not shown: the currency above is" : ""}
                  <button type="button" className="btn small" style={{ marginLeft: 6 }} data-testid="currency-symbol-move"
                    onClick={() => patchSettings({ currencySymbol: undefined, ...(q.settings.currencyCode ? {} : { affixText: q.settings.affixText ?? q.settings.currencySymbol, affixSide: q.settings.affixSide ?? (q.settings.symbolSide === "right" ? "right" : "left") }) })}>
                    {q.settings.currencyCode ? "remove it" : "move to custom text"}
                  </button>
                </span>
              )}
              <label className="f" style={{ width: 130 }}><span>Symbol side</span>
                <select className="select" data-testid="symbol-side"
                  value={q.settings.symbolSide ?? "left"}
                  onChange={(e) => patchSettings({ symbolSide: e.target.value === "right" ? "right" : undefined })}>
                  <option value="left">left (₹ 1,000)</option>
                  <option value="right">right (1,000 ₹)</option>
                </select></label>
            </>
          )}
        </div>
      )}

      {/* AUTO-NEXT (engine autoNext.ts): single-answer questions only — a multi-select waits for Next by design */}
      {autoNextKind(q) && (
        <label className="f" style={{ maxWidth: 360 }} title="Choosing an answer moves the page on — when every question on the page takes one answer and is answered">
          <span>Auto-next{autoNextKind(q) === "grid" ? " (when every row is answered)" : ""}</span>
          <select className="select" data-testid="question-auto-next" value={q.settings.autoNext === undefined ? "" : q.settings.autoNext ? "on" : "off"}
            onChange={(e) => patchSettings({ autoNext: e.target.value === "" ? undefined : e.target.value === "on" })}>
            <option value="">Survey default ({s.def.branding?.layout?.autoAdvance ? "on" : "off"})</option>
            <option value="on">On — move on when answered</option>
            <option value="off">Off — wait for Next</option>
          </select>
        </label>
      )}
      {/*
        WHAT MAY ANSWER OR LEAVE THIS QUESTION BY ITSELF (2026-11-12) — three separate switches, never one:
        auto-next above (leaving), the single-option rule (selecting, and whether the question is still shown), and
        consent, which turns every one of them off for this question.
      */}
      {["single_select", "multi_select", "dropdown", "image_select", "ranking"].includes(q.type) && !isConsentQuestion(q) && (
        <label className="f" style={{ maxWidth: 420 }} title="When this respondent's list has been narrowed to exactly one ordinary answer on a required question">
          <span>When only one answer is left</span>
          <select className="select" data-testid="question-single-option" value={(q.settings as { singleOption?: string }).singleOption ?? ""}
            onChange={(e) => patchSettings({ singleOption: e.target.value || undefined } as never)}>
            <option value="">Select it and skip the question (default)</option>
            <option value="select">Select it and still show the question</option>
            <option value="ask">Do nothing — the respondent answers</option>
          </select>
        </label>
      )}
      {["single_select", "multi_select", "dropdown", "image_select"].includes(q.type) && (
        <label className="f" style={{ maxWidth: 420 }} title="A consent question is never answered for the respondent (no auto-punch, no default, no single-option rule) and never moves the page on by itself">
          <span>Consent question</span>
          <select className="select" data-testid="question-consent" value={(q.settings as { consent?: boolean }).consent === undefined ? "" : (q.settings as { consent?: boolean }).consent ? "yes" : "no"}
            onChange={(e) => patchSettings({ consent: e.target.value === "" ? undefined : e.target.value === "yes" } as never)}>
            <option value="">Recognise automatically ({isConsentQuestion({ ...q, settings: { ...q.settings, consent: undefined } } as never) ? "yes — treated as consent" : "no"})</option>
            <option value="yes">Yes — the respondent must choose and press Next</option>
            <option value="no">No — an ordinary question</option>
          </select>
        </label>
      )}
      {(q.type === "conjoint_task" || q.type === "maxdiff_task") && (
        <>
          <label className="f" style={{ maxWidth: 420 }} title="How the tasks of this exercise are shown. The stored answer is the same either way.">
            <span>Tasks on screen</span>
            <select className="select" data-testid="question-task-paging" value={(q.settings as { taskPaging?: string }).taskPaging ?? "one"}
              onChange={(e) => patchSettings({ taskPaging: e.target.value === "all" ? "all" : undefined } as never)}>
              <option value="one">One task at a time (Next steps through them)</option>
              <option value="all">All tasks stacked on one page</option>
            </select>
          </label>
          {(q.settings as { taskPaging?: string }).taskPaging !== "all" && (
            <label className="f" style={{ maxWidth: 420 }} title="After a task is answered, show the next task by itself. The page itself is still left with Next.">
              <span>Move to the next task when answered</span>
              <select className="select" data-testid="question-task-auto-next" value={(q.settings as { taskAutoNext?: boolean }).taskAutoNext ? "on" : "off"}
                onChange={(e) => patchSettings({ taskAutoNext: e.target.value === "on" ? true : undefined } as never)}>
                <option value="off">Off — the respondent presses Next</option>
                <option value="on">On</option>
              </select>
            </label>
          )}
        </>
      )}
      {SCALAR_TEXT_TYPES.includes(q.type) && <OpenEndResponseField q={q} patchSettings={patchSettings} />}

      {SCALAR_TEXT_TYPES.includes(q.type) && (
        <label className="f" style={{ maxWidth: 420 }}><span>Placeholder</span>
          <input className="input" data-testid="placeholder"
            placeholder="shown in the empty box"
            value={q.settings.placeholder ?? ""}
            onChange={(e) => patchSettings({ placeholder: e.target.value || undefined })} /></label>
      )}

      {/*
        * "I DON'T KNOW" (2026-11-02, engine dontKnow.ts) — open text and numbers only, off unless switched on here.
        * The choice is stored beside the answer and exported as its own column, so turning it on changes nothing
        * about the answer's own variable.
        */}
      {dontKnowEligible(q) && (
        <div className="row" style={{ gap: 12, alignItems: "flex-end", flexWrap: "wrap" }} data-testid="dont-know-setting">
          <label className="row" style={{ gap: 8, fontSize: 13.5 }}>
            <input type="checkbox" data-testid="dont-know-toggle"
              checked={q.settings.dontKnow === true}
              onChange={(e) => patchSettings({ dontKnow: e.target.checked ? true : undefined })} />
            <span>
              Enable “I don't know” option —{" "}
              <span className="muted">respondents can choose it instead of {q.type === "numeric" ? "a number" : "typing an answer"}; exported as {q.variableName}_DK, never as an answer</span>
            </span>
          </label>
          {q.settings.dontKnow === true && (
            <label className="f" style={{ width: 240 }}><span>Its label</span>
              <input className="input" data-testid="dont-know-label" placeholder="I don't know"
                value={q.settings.dontKnowLabel ?? ""}
                onChange={(e) => patchSettings({ dontKnowLabel: e.target.value || undefined })} /></label>
          )}
        </div>
      )}

      {/*
        * A VERIFICATION QUESTION (2026-12-10, engine verification.ts) — a text question that asks the respondent to
        * type a word drawn as a picture, or count the shapes in one. Off unless switched on here.
        */}
      {(q.type === "open_text" || q.type === "long_text") && (
        <div className="row" style={{ gap: 12, alignItems: "flex-end", flexWrap: "wrap" }} data-testid="verification-setting">
          <label className="row" style={{ gap: 8, fontSize: 13.5 }}>
            <input type="checkbox" data-testid="verification-toggle"
              checked={!!q.settings.verification}
              onChange={(e) => patchSettings({ verification: e.target.checked ? { kind: "typed", onFail: "block" } : undefined })} />
            <span>
              Verification question —{" "}
              <span className="muted">shows a picture and asks the respondent to type what is in it; stops form-filling scripts, not a determined person or an AI agent</span>
            </span>
          </label>
          {q.settings.verification && (<>
            <label className="f" style={{ width: 200 }}><span>The task</span>
              <select className="input" data-testid="verification-kind" value={q.settings.verification.kind}
                onChange={(e) => patchSettings({ verification: { ...q.settings.verification!, kind: e.target.value === "count" ? "count" : "typed" } })}>
                <option value="typed">Type the word shown</option>
                <option value="count">Count the shapes</option>
              </select></label>
            <label className="f" style={{ width: 260 }}><span>A wrong answer</span>
              <select className="input" data-testid="verification-onfail" value={q.settings.verification.onFail}
                onChange={(e) => patchSettings({ verification: { ...q.settings.verification!, onFail: e.target.value === "flag" ? "flag" : "block" } })}>
                <option value="block">holds the page until it is right</option>
                <option value="flag">is let through and flagged for review</option>
              </select></label>
          </>)}
        </div>
      )}

      {/*
        * SCALE END LABELS.
        *
        * `scale_labels` has been a declared capability on fifteen variants
        * since the taxonomy work, the settings keys exist, and the renderers
        * read them — but nothing in the Studio ever wrote them. The slider
        * variant's own config file says these "are edited in the ordinary
        * panels"; they were not. So every NPS in the product showed the
        * renderer's hard-coded "Not at all likely" / "Extremely likely",
        * which is exactly what the review asked to be able to change.
        */}
      {has("scale_labels") && scaleLabelKeys && (
        <div className="row">
          <label className="f" style={{ minWidth: 220 }}><span>Left end label</span>
            <input className="input" data-testid="scale-left-label"
              placeholder={scaleLabelKeys[0] === "npsLeftLabel" ? "Not at all likely" : String(q.settings.minValue ?? "")}
              value={(q.settings as Record<string, unknown>)[scaleLabelKeys[0]] as string ?? ""}
              onChange={(e) => patchSettings({ [scaleLabelKeys[0]]: e.target.value || undefined } as Partial<Question["settings"]>)} /></label>
          <label className="f" style={{ minWidth: 220 }}><span>Right end label</span>
            <input className="input" data-testid="scale-right-label"
              placeholder={scaleLabelKeys[1] === "npsRightLabel" ? "Extremely likely" : String(q.settings.maxValue ?? "")}
              value={(q.settings as Record<string, unknown>)[scaleLabelKeys[1]] as string ?? ""}
              onChange={(e) => patchSettings({ [scaleLabelKeys[1]]: e.target.value || undefined } as Partial<Question["settings"]>)} /></label>
        </div>
      )}

      {/*
        * LABELS ON PARTICULAR SCALE POINTS.
        *
        * The end labels say what the extremes mean. The review asked to be
        * able to say what the middle means too — "0 → Not at all likely,
        * 5 → Likely, 10 → Extremely likely" — which is what a scale with a
        * labelled midpoint needs and what nothing in the product offered.
        * Only drawn for a scale short enough to label point by point.
        */}
      {has("scale_labels") && scaleLabelKeys?.[0] === "npsLeftLabel" && scalePoints.length > 0 && scalePoints.length <= 16 && (
        <details className="card" style={{ padding: 10 }} data-testid="scale-point-labels">
          <summary style={{ cursor: "pointer", fontSize: 13.5 }}>
            Label individual points{pointLabelCount ? ` — ${pointLabelCount} set` : ""}
          </summary>
          <div className="row" style={{ flexWrap: "wrap", marginTop: 8 }}>
            {scalePoints.map((n) => (
              <label key={n} className="f" style={{ width: 150, marginBottom: 6 }}>
                <span>{n}</span>
                <input className="input" data-testid={`scale-point-${n}`}
                  placeholder="(no label)"
                  value={q.settings.scalePointLabels?.[String(n)] ?? ""}
                  onChange={(e) => {
                    const next = { ...(q.settings.scalePointLabels ?? {}) };
                    if (e.target.value) next[String(n)] = e.target.value; else delete next[String(n)];
                    patchSettings({ scalePointLabels: Object.keys(next).length ? next : undefined });
                  }} />
              </label>
            ))}
          </div>
        </details>
      )}

      {q.options.some((o) => o.flags?.includes("other_specify")) && (
        <label className="row" style={{ gap: 8, fontSize: 13.5 }} data-testid="other-specify-required">
          <input type="checkbox"
            checked={!q.settings.otherSpecifyOptional}
            onChange={(e) => patchSettings({ otherSpecifyOptional: e.target.checked ? undefined : true })} />
          <span>
            Require the “Other” text —{" "}
            <span className="muted">respondents who pick Other cannot continue until they say what it is</span>
          </span>
        </label>
      )}

      {/*
        * WHAT MAY BE TYPED INTO THE "OTHER" BOX.
        * It accepted anything, because nothing ever checked it — the only
        * rule applied to that text was that it must not be empty. "Anything"
        * stays the default, so no survey already in field starts refusing an
        * answer it used to take.
        */}
      {q.options.some((o) => o.flags?.includes("other_specify")) && (
        <label className="f" style={{ width: 230 }}><span>“Other” accepts</span>
          <select className="select" data-testid="other-specify-format"
            value={q.settings.otherSpecifyFormat ?? ""}
            onChange={(e) => patchSettings({ otherSpecifyFormat: (e.target.value || undefined) as "text" | "numeric" | "alphanumeric" | undefined })}>
            <option value="">anything</option>
            <option value="text">text only</option>
            <option value="numeric">numbers only</option>
            <option value="alphanumeric">letters and numbers</option>
          </select></label>
      )}

      {(q.type === "multi_select" || q.type === "multi_dropdown" || q.type === "image_select" || q.type === "ranking") && has("min_max_selections") && (
        <div className="row">
          <label className="f"><span>Min selections</span>
            <CountInput data-testid="min-selections" value={q.settings.minSelections}
              onChange={(v) => patchSettings({ minSelections: v })} /></label>
          <label className="f"><span>Max selections</span>
            <CountInput data-testid="max-selections" value={q.settings.maxSelections}
              onChange={(v) => patchSettings({ maxSelections: v })} /></label>
          {q.settings.minSelections != null && q.settings.maxSelections != null
            && q.settings.minSelections > q.settings.maxSelections && (
            <span className="chip warn" data-testid="selections-inverted">min is above max — nothing can satisfy both</span>
          )}
        </div>
      )}

      {(q.type === "hidden" || q.type === "calculated") && (
        <label className="f"><span>{q.type === "calculated" ? "Expression (calc DSL)" : "Default value"}</span>
          <input className="input mono"
            value={q.type === "calculated" ? (q.settings.expression ?? "") : String(q.settings.defaultValue ?? "")}
            placeholder={q.type === "calculated" ? "Q1 + Q2 + Q3" : ""}
            onChange={(e) =>
              q.type === "calculated"
                ? patchSettings({ expression: e.target.value })
                : patchSettings({ defaultValue: e.target.value })
            } /></label>
      )}

      {q.type === "hotspot" && (
        <>
          <label className="f"><span>Stimulus image URL</span>
            <input className="input" value={q.settings.imageUrl ?? ""}
              placeholder="https://…/image.jpg"
              onChange={(e) => patchSettings({ imageUrl: e.target.value || undefined })} /></label>
          <div className="row">
            <label className="f"><span>Min points</span>
              <CountInput value={q.settings.minSelections}
                onChange={(v) => patchSettings({ minSelections: v })} /></label>
            <label className="f"><span>Max points</span>
              <CountInput min={1} allowEmpty={false} value={q.settings.maxSelections ?? 1}
                onChange={(v) => patchSettings({ maxSelections: v ?? 1 })} /></label>
          </div>
          {q.settings.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={q.settings.imageUrl} alt="stimulus preview" style={{ maxWidth: 320, borderRadius: 8, border: "1px solid var(--border)" }} />
          )}
        </>
      )}

      {(q.type === "conjoint_task" || q.type === "maxdiff_task" || q.type === "acbc_task") && (
        <>
          <label className="f"><span>Design file</span>
            <select className="select" value={q.settings.designRef ?? ""}
              data-testid="design-ref"
              onChange={(e) => patchSettings({
                designRef: e.target.value || undefined,
                /* NEW (#15): picking a design for a question that never had one turns on EXACT version balance — written
                   into the survey, so surveys saved before keep their seed-derived versions */
                ...(e.target.value && !q.settings.designRef && !q.settings.versionBalance ? { versionBalance: { exact: true } } : {}),
              })}>
              <option value="">— pick a generated design —</option>
              {s.def.designs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.kind} v{d.version})</option>)}
            </select></label>
          {q.settings.designRef && new Set(((s.def.designs.find((d) => d.id === q.settings.designRef)?.file?.rows ?? []) as Record<string, unknown>[]).map((r) => String(r.version ?? "1"))).size > 1 && (
            <BalanceSettings value={q.settings.versionBalance} onChange={(b) => patchSettings({ versionBalance: b })} what="the design version" testId="version-balance" />
          )}
          {s.def.designs.length === 0 && (
            <div className="chip warn" data-testid="no-designs" style={{ marginTop: -6 }}>
              No designs yet — generate one in{" "}
              <button className="btn small" style={{ marginLeft: 4 }}
                onClick={() => s.goToTab?.("designs")}>Design Generators →</button>
              {" "}then come back and pick it here.
            </div>
          )}
        </>
      )}

      <VariantSettings q={q} v={variantDef} patch={patch} patchSettings={patchSettings} />
      {showLayout && builder.layoutLast && (
        <div data-testid="layout-block">
          <h3 className="sec">Layout</h3>
          <div className="row">{layoutControl}</div>
        </div>
      )}

      </>
      )}
    </div>
  );
}

/**
 * Standard / Live View — a per-question switch, not application navigation.
 *
 * It belongs to the question currently open, so opening another one starts in
 * Standard again; neither view is privileged and neither can be skipped past.
 * The mode lives in the canvas context because the property panel, which is a
 * sibling column in the Studio shell, has to know about it too.
 */
function QuestionViewSwitch({ q }: { q: Question }) {
  const canvas = useCanvas();
  React.useEffect(() => { canvas?.attach(q.id); }, [q.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!canvas) return null;
  return (
    <div className="qview" data-testid="question-view-switch">
      <div className="lc-seg" role="group" aria-label="Question view">
        <button className={canvas.mode === "standard" ? "on" : ""} data-testid="view-standard"
          onClick={() => { canvas.setMode("standard"); canvas.select(null); }}
          title="The full programming interface">
          <Icon name="settings" size={14} /> Standard
        </button>
        <button className={canvas.mode === "live" ? "on" : ""} data-testid="view-live"
          onClick={() => canvas.setMode("live")}
          title="The question as a respondent sees it — click any part to program it">
          <Icon name="sparkle" size={14} /> Live View
        </button>
      </div>
      <span className="grow" />
      <SaveChip />
    </div>
  );
}

/** The existing save state, shown where the editing happens. */
function SaveChip() {
  const s = useStudio();
  const k = s.saveState.kind;
  const label = k === "saving" ? "Saving…" : k === "saved" || k === "clean" ? "Saved"
    : k === "dirty" ? "Editing" : k;
  return (
    <span className={`lc-save ${k}`} data-testid="question-save-state">
      {k === "saved" || k === "clean" ? "✓ " : ""}{label}
    </span>
  );
}

/**
 * Esc closes the open question. Listens on the document because the card is
 * not focusable, so a keypress lands on the body — but yields to anything
 * modal (the variant picker, a menu, a dialog), which owns Esc while open.
 */
function EscapeCloses({ onClose }: { onClose: () => void }) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('[role="dialog"], .modal, .menu, .picker, [data-modal]')) return;
      if (document.querySelector('[role="dialog"], .modal-back, .menu-scrim')) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return null;
}

// `parsePastedOptions` now lives in the engine (optionsPaste.ts) beside the
// replace/append planner; re-exported so existing imports keep working.
export { parsePastedOptions };

/**
 * The subtle bar between questions.
 *
 * A page break is offered here, but only where it would do something: at the
 * start or end of a page there is nothing to split off. It stays visually
 * quieter than "+ Question" because it is structure, not content — and it does
 * NOT create a block. The block-level split lives on the block header.
 */
function InsertBar({
  onQuestion, onPick, onPageBreak, onLibrary,
}: { onQuestion(): void; onPick(): void; onPageBreak?(): void; onLibrary?(): void }) {
  return (
    <div className="insert-bar">
      <span className="insert-line" />
      <button className="btn small" data-testid="add-question-here" onClick={onQuestion} title="Add a question here">
        + Question
      </button>
      <button className="btn small" data-testid="add-question-type" onClick={onPick} title="Pick a question type from the full library">▾ type…</button>
      {/* 2026-11-14: in the block it serves — the copied questions arrive beside this block (or in it while it is empty) */}
      {onLibrary && (
        <button className="btn small" data-testid="library-open" onClick={onLibrary}
          title="Copy pages or questions from another of your surveys into this part of the survey — codes, rules and piping follow">⇣ From another survey</button>
      )}
      {onPageBreak && (
        <button className="btn small ghost" data-testid="add-page-break" data-command={BLOCK_COMMANDS.ADD_PAGE_BREAK} onClick={onPageBreak}
          title="Start a new respondent page here — the block stays one block">
          ⎯ Page break
        </button>
      )}
      <span className="insert-line" />
    </div>
  );
}


/**
 * Rewrite every reference inside `node` that names something the copy renamed.
 *
 * Deliberately a string rewrite over the whole subtree rather than a list of
 * known fields: a reference can be a question id in `sourceQuestionId`, a page
 * id in `skipLogic[].target.ref`, a code inside a condition or a `{{Q3}}` in a
 * sentence, and a hand-kept list of the places it can appear is how the last
 * one gets forgotten. Only EXACT matches are rewritten, so a label that happens
 * to contain a code is left alone; piped tokens are matched on their ref.
 */
function remapRefs(node: any, map: Map<string, string>, skipKeys = new Set<string>()): void {
  if (Array.isArray(node)) { for (const x of node) remapRefs(x, map, skipKeys); return; }
  if (!node || typeof node !== "object") return;
  for (const key of Object.keys(node)) {
    if (skipKeys.has(key)) continue;
    const v = node[key];
    if (typeof v === "string") {
      if (map.has(v)) { node[key] = map.get(v)!; continue; }
      if (v.includes("{{")) {
        node[key] = v.replace(PIPE_TOKEN_RE, (whole, body: string) => {
          const ref = body.trim().split(/[.[|]/)[0].trim();
          const to = map.get(ref);
          return to ? whole.replace(ref, to) : whole;
        });
      }
      continue;
    }
    remapRefs(v, map, skipKeys);
  }
}

export function QuestionsPanel() {
  const s = useStudio();
  const [pickerAt, setPickerAt] = React.useState<{ pageId: string; pos: number } | null>(null);
  /* the block From another survey was opened from (its id); null = closed */
  const [libraryFor, setLibraryFor] = React.useState<string | null>(null);
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({});
  const [menuFor, setMenuFor] = React.useState<string | null>(null);
  const { previewBlock, modal: previewBlockModal } = usePreviewBlock();
  const [moveFor, setMoveFor] = React.useState<string | null>(null);
  const selected = s.def.questions.find((q) => q.id === s.selectedQuestionId);
  const pages = listPages(s.def.flow as any[]);

  /*
   * FOLLOW A SELECTION MADE ELSEWHERE. A node clicked on the Flow canvas, a
   * row in Grid, a chip in Intelligent, a palette result — all select
   * through the one store, and when this panel is on screen (alone or as a
   * split pane) the card must come into view, or "click Q12 in Flow, see
   * Q12 in Studio" (round 2, §4) is a selection nobody can see. Scrolls
   * only when the card is off screen, so a click on the card itself never
   * jumps the page.
   */
  const rootRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const id = s.selectedQuestionId;
    const root = rootRef.current;
    if (!id || !root) return;
    const el = root.querySelector<HTMLElement>(`[data-testid="qcard"][data-qid="${CSS.escape(id)}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const host = root.closest<HTMLElement>(".split-body, .center") ?? root;
    const h = host.getBoundingClientRect();
    if (r.top < h.top || r.bottom > h.bottom) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [s.selectedQuestionId]);
  const blocks = listBlocks(s.def.flow as any[]);
  const placed = new Set(pages.flatMap((p) => p.node.questionIds));
  const unplaced = s.def.questions.filter((q) => !placed.has(q.id));

  const focusQuestion = (qid: string) => {
    s.select(qid);
    // the editor mounts on the next render — retry briefly until it exists
    let tries = 0;
    const attempt = () => {
      const el = document.getElementById(`qtext_${qid}`);
      if (el) {
        el.focus();
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      } else if (tries++ < 20) {
        setTimeout(attempt, 50);
      }
    };
    setTimeout(attempt, 30);
  };

  /** Insert a question in a block at position pos (after pos-1). */
  const insertQuestion = (pageId: string, pos: number, variant?: QuestionVariantDef) => {
    const v = variant ?? variantRegistry.get("single_select.radio")!;
    const q = createFromVariant(v, nextQuestionNaming(s.def));
    s.update((d) => { addQuestion(d, q, { pageId, index: pos }); });
    focusQuestion(q.id);
    if (variant) s.toast(`Added ${variant.familyLabel} → ${variant.name}`);
  };

  /* ------------------------------------------------------------- blocks */

  /**
   * A Block is a page node. The schema is unchanged — this is a change of
   * mental model, not of data: "Block" is what a page has always been, and
   * calling it one stops page breaks looking like questions.
   */

  /**
   * ADD A BLOCK — at the end of the survey, in front of the End node.
   *
   * THE BUG THIS REPLACES, because it is worth not reintroducing. The old
   * version found the last PAGE via `listPages` and inserted a sibling next to
   * it. `listPages` walks recursively, and a `PageRef.parent` is the array the
   * page actually sits in — which, the moment any block has a page break, is
   * that block's `children`. So "+ Add block" appended a page INSIDE the last
   * block: the block count did not change, a second PAGE BREAK row appeared,
   * and the button had silently performed a page-break action under an Add
   * Block label. Nested in a group, a branch or a loop it was worse — the new
   * block landed inside the branch path, visible only to some respondents.
   *
   * Worse still, the page it created was unreachable: the insert bar is
   * rendered per existing question and the empty-block bar keys off the whole
   * block's count, so a 0-question page inside a non-empty block got no
   * "+ Question" control at all, and `containerSlots` returns [] for `block`
   * so the Flow panel could not move or delete it either. The only way out was
   * "remove page break".
   *
   * That is almost certainly the "Add Block opens Paste" report: nothing
   * appeared to happen, and the next control anybody reaches for is
   * "📋 paste a list", which sits beside "+ option" in the selected
   * question. Paste was never wired to this button — see the note by
   * BLOCK_COMMANDS below.
   *
   * The fix is to stop deriving the insertion point from a page at all. A new
   * block goes at the TOP LEVEL, before the End node, which is exactly what
   * the Survey Flow tab's own "+ Add block" already did (`endTarget`) — two
   * buttons with one label now do one thing.
   */
  const addBlock = () => {
    s.update((d) => {
      const flow = d.flow as any[];
      const at = flow.findIndex((n) => n?.type === "end");
      flow.splice(at < 0 ? flow.length : at, 0, newBlockNode());
    });
    s.toast("Block added");
  };

  /*
   * A BLOCK AT A CHOSEN PLACE, AND A BLOCK MOVED BEFORE / AFTER ANOTHER (2026-11-12). Both go through the engine's
   * blockPlacement (the calls Intelligent Mode's create_block / move_block make), so the Studio and the assistant
   * cannot disagree about where "before Block 3" is. The dialog previews a move before it happens.
   */
  const [placement, setPlacement] = React.useState<BlockPlacementRequest | null>(null);
  const addBlockAt = (title: string, position: BlockPosition) => {
    let bad: string | null = null;
    s.update((d) => {
      const node = newBlockNode() as any;
      if (title) node.title = title;
      bad = insertBlockAt(d as never, node, position);
    });
    s.toast(bad ? `Block not added: ${bad}` : "Block added");
  };
  const moveBlockToPosition = (blockId: string, position: BlockPosition) => {
    let bad: string | null = null;
    s.update((d) => { bad = moveBlockTo(d as never, blockId, position); });
    s.toast(bad ? `Block not moved: ${bad}` : "Block moved");
  };

  /** The same block, resolved inside a draft definition. */
  const blockIn = (d: any, blockId: string) =>
    listBlocks(d.flow as any[]).find((b) => b.id === blockId);

  const renameBlock = (blockId: string, title: string) =>
    s.update((d) => {
      const b = blockIn(d, blockId);
      if (b) b.node.title = title || undefined;
    });
  const [mediaFor, setMediaFor] = React.useState<string | null>(null);
  const setBlockMedia = (blockId: string, url: string | undefined) =>
    s.update((d) => {
      const b = blockIn(d, blockId);
      if (b) (b.node as any).mediaUrl = url || undefined;
    });

  /**
   * Whether respondents see this block's name. Three states: inherit the
   * survey default (unset), always show, always hide. The Studio shows the
   * name regardless — it is the programmer's label first.
   */
  const setBlockShowTitle = (blockId: string, v: boolean | undefined) =>
    s.update((d) => {
      const b = blockIn(d, blockId);
      if (!b) return;
      if (v === undefined) delete (b.node as any).showTitle;
      else (b.node as any).showTitle = v;
    });
  const surveyShowsTitles = s.def.branding?.layout?.showBlockTitles ?? true;
  const blockShowsTitle = (b: BlockRef) =>
    ((b.node as any).showTitle as boolean | undefined) ?? surveyShowsTitles;

  /** An optional heading for one page of a multi-page block. */
  const renamePage = (blockId: string, pageIdx: number, title: string) =>
    s.update((d) => {
      const p = blockIn(d, blockId)?.pages[pageIdx];
      if (p) (p.node as any).title = title || undefined;
    });

  /*
   * A block goes the same way a question does: the dialog lists what OUTSIDE
   * the block referred to anything inside it, and confirming prunes those
   * references in the same undo step. Wiring between the block's own
   * questions is not listed — it is going with them, and burying the
   * external breakage under it is what makes such a list unread.
   */
  const deleteBlock = (blockId: string) => {
    const b = blocks.find((x) => x.id === blockId);
    if (!b) return;
    const qids = b.pages.flatMap((p) => p.node.questionIds);
    setPendingDelete({
      ids: qids, blockId,
      code: `${(b as any).title || "this block"}${qids.length ? ` and its ${qids.length} question${qids.length === 1 ? "" : "s"}` : ""}`,
      refs: referencesToMany(s.def, qids),
    });
  };

  const confirmDeleteBlock = (blockId: string, qids: string[], label: string) => {
    setPendingDelete(null);
    s.labelNextEdit(`delete ${label}`);
    s.update((d) => {
      const hit = blockIn(d, blockId);
      if (!hit) return;
      const ids = hit.pages.flatMap((p) => p.node.questionIds);
      pruneReferencesToMany(d, ids);
      hit.parent.splice(hit.parent.indexOf(hit.node), 1);
    });
    if (s.selectedQuestionId && qids.includes(s.selectedQuestionId)) s.select(null);
  };

  /**
   * Copy a block and every question in it, ids and codes freshly minted.
   * Page breaks are part of the block, so the copy keeps its pagination.
   */
  const duplicateBlock = (blockId: string) =>
    s.update((d) => {
      const hit = blockIn(d, blockId);
      if (!hit) return;
      /**
       * A COPIED BLOCK POINTS AT ITSELF, NOT AT THE BLOCK IT CAME FROM.
       *
       * Fresh page ids were minted here and nothing was rewritten to use them,
       * so every `skipLogic.target.ref` in the copy still named the ORIGINAL
       * block's page: a respondent who took the copy jumped back into the
       * source. The same held for a display rule inside the block that tested
       * a question inside the block — it went on testing the original.
       *
       * So the copy is made in two passes: mint the new identities first,
       * building a map of what became what, then rewrite every reference the
       * copies hold that names something inside the block.
       */
      const idMap = new Map<string, string>();
      const copiedQuestions: any[] = [];
      /*
       * ONE `taken` SET FOR THE WHOLE BLOCK.
       *
       * The copies are minted before any of them is in the definition, so
       * recomputing the used names per question would hand the same suffix to
       * every question in the block — the bug this fixes, multiplied by the
       * block's length.
       */
      const taken = usedNames(d);
      const copyPage = (page: any) => {
        const newIds: string[] = [];
        for (const qid of page.questionIds) {
          const q = d.questions.find((x: any) => x.id === qid);
          if (!q) continue;
          const copy = cloneQuestion(q, taken, uid);
          idMap.set(q.id, copy.id);
          /* questions are named by code and by variable name as well as by id
             — see `getQuestionByCodeOrVar` — and all three have to travel */
          if (q.code) idMap.set(q.code, copy.code);
          if (q.variableName) idMap.set(q.variableName, copy.variableName);
          d.questions.push(copy);
          copiedQuestions.push(copy);
          newIds.push(copy.id);
        }
        const out: any = { type: "page", id: uid("page"), questionIds: newIds };
        idMap.set(page.id, out.id);
        if (page.title) out.title = page.title;
        return out;
      };
      const copies = hit.pages.map((p) => copyPage(p.node));
      const title = hit.title ? `${hit.title} (copy)` : undefined;
      const node = copies.length === 1
        ? { ...copies[0], ...(title ? { title } : {}) }
        : { type: "block", id: uid("block"), ...(title ? { title } : {}), children: copies };
      idMap.set(hit.node.id, node.id);
      /* `questionIds` are already the new ones; everything else is rewritten */
      for (const q of copiedQuestions) remapRefs(q, idMap);
      remapRefs(node, idMap, new Set(["questionIds"]));
      hit.parent.splice(hit.parent.indexOf(hit.node) + 1, 0, node);
    });

  const moveBlock = (blockId: string, dir: -1 | 1) =>
    s.update((d) => {
      const all = listBlocks(d.flow as any[]);
      const i = all.findIndex((x) => x.id === blockId);
      const target = all[i + dir];
      if (i < 0 || !target || target.parent !== all[i].parent) return; // siblings only
      const arr = all[i].parent;
      const a = arr.indexOf(all[i].node);
      const b = arr.indexOf(target.node);
      [arr[a], arr[b]] = [arr[b], arr[a]];
    });

  /* -------------------------------------------------------- page breaks */

  /**
   * Split one page of a block in two at `pos`. The block does not change:
   * it gains a page, so the respondent gets an extra page inside it.
   */
  const addPageBreak = (pageId: string, pos: number) => {
    s.update((d) => {
      for (const b of listBlocks(d.flow as any[])) {
        const page = b.pages.find((p) => p.node.id === pageId)?.node as any;
        if (!page) continue;
        if (pos <= 0 || pos >= page.questionIds.length) return; // nothing to split
        const rest = page.questionIds.slice(pos);
        page.questionIds = page.questionIds.slice(0, pos);
        const newPage = { type: "page", id: uid("page"), questionIds: rest };
        const blockNode = wrapBlock(b);
        const kids: any[] = blockNode.children;
        kids.splice(kids.indexOf(page) + 1, 0, newPage);
        return;
      }
    });
    s.toast("Page break added — same block, new respondent page");
  };

  /** Remove the break between page i and page i+1: the two pages become one. */
  const removePageBreak = (blockId: string, i: number) =>
    s.update((d) => {
      const b = blockIn(d, blockId);
      if (!b || !b.wrapped || i < 0 || i + 1 >= b.pages.length) return;
      const kids: any[] = b.node.children;
      const first = b.pages[i].node as any;
      const second = b.pages[i + 1].node as any;
      first.questionIds.push(...second.questionIds);
      kids.splice(kids.indexOf(second), 1);
      unwrapIfSingle(b);
    });

  /** Nudge a break past one question, in either direction. */
  const movePageBreak = (blockId: string, i: number, dir: -1 | 1) =>
    s.update((d) => {
      const b = blockIn(d, blockId);
      if (!b || i < 0 || i + 1 >= b.pages.length) return;
      const before = b.pages[i].node as any;
      const after = b.pages[i + 1].node as any;
      if (dir === -1) {
        if (before.questionIds.length <= 1) return; // never leave a page empty
        after.questionIds.unshift(before.questionIds.pop());
      } else {
        if (after.questionIds.length <= 1) return;
        before.questionIds.push(after.questionIds.shift());
      }
    });

  /** Promote everything after a break into a block of its own. */
  const splitBlockAtBreak = (blockId: string, i: number) => {
    s.update((d) => {
      const b = blockIn(d, blockId);
      if (!b || !b.wrapped || i + 1 >= b.pages.length) return;
      const kids: any[] = b.node.children;
      const tail = b.pages.slice(i + 1).map((p) => p.node as any);
      for (const p of tail) kids.splice(kids.indexOf(p), 1);
      const node = tail.length === 1
        ? tail[0]
        : { type: "block", id: uid("block"), children: tail };
      b.parent.splice(b.parent.indexOf(b.node) + 1, 0, node);
      unwrapIfSingle(b);
    });
    s.toast("New block started");
  };

  /**
   * SPLIT A BLOCK at a question — everything from here down becomes a block.
   *
   * Had the same defect as `addBlock`: it spliced into the PAGE's parent
   * array, so splitting a question inside a block that had page breaks put the
   * "new block" into that block's `children` and produced another page break
   * while toasting "Block split".
   *
   * It now works at block level, and it means the same thing as the "split
   * block" control on a page break: this page's tail AND every page below it
   * in the block leave together. Anything else would be a split that left half
   * the block on the far side of the new one.
   */
  const splitBlock = (pageId: string, pos: number) => {
    s.update((d) => {
      const b = listBlocks(d.flow as any[]).find((x) => x.pages.some((p) => p.node.id === pageId));
      if (!b) return;
      const pi = b.pages.findIndex((p) => p.node.id === pageId);
      const page: any = b.pages[pi].node;
      const moved = (page.questionIds ?? []).slice(pos);
      /* nothing to move is not a split — leave the flow exactly as it was */
      if (!moved.length) return;
      page.questionIds = page.questionIds.slice(0, pos);

      const tailPage: any = { type: "page", id: uid("page"), questionIds: moved };

      if (!b.wrapped) {
        /* a bare page: the new block is simply its next sibling */
        b.parent.splice(b.parent.indexOf(b.node) + 1, 0, tailPage);
        return;
      }

      /* wrapped: the tail page and every page after it leave the wrapper */
      const kids: any[] = b.node.children;
      const below = b.pages.slice(pi + 1).map((p) => p.node as any);
      for (const p of below) kids.splice(kids.indexOf(p), 1);
      const tail = [tailPage, ...below];
      const node = tail.length === 1
        ? tail[0]
        : { type: "block", id: uid("block"), children: tail };
      b.parent.splice(b.parent.indexOf(b.node) + 1, 0, node);
      unwrapIfSingle(b);
    });
    s.toast("Block split");
  };

  /** Merge a block into the one above it, keeping both blocks' page breaks. */
  const mergeUp = (blockId: string) =>
    s.update((d) => {
      const all = listBlocks(d.flow as any[]);
      const i = all.findIndex((b) => b.id === blockId);
      if (i <= 0) return;
      const cur = all[i];
      const prev = all[i - 1];
      if (prev.parent !== cur.parent) return;
      const curPages = cur.pages.map((p) => p.node as any);
      if (curPages.length === 1 && prev.pages.length === 1) {
        // the simple case stays simple: one page absorbs the other
        (prev.pages[0].node as any).questionIds.push(...curPages[0].questionIds);
      } else {
        const target = wrapBlock(prev);
        for (const p of curPages) target.children.push(p);
      }
      cur.parent.splice(cur.parent.indexOf(cur.node), 1);
    });

  /** Move a question into another block, appended to its last page. */
  const moveQuestionToBlock = (qid: string, blockId: string) =>
    s.update((d) => {
      for (const pg of listPages(d.flow as any[])) {
        const k = pg.node.questionIds.indexOf(qid);
        if (k >= 0) pg.node.questionIds.splice(k, 1);
      }
      const target = blockIn(d, blockId);
      const last = target?.pages[target.pages.length - 1];
      (last?.node as any)?.questionIds.push(qid);
    });

  /** Reorder within a block; crossing the edge moves to the adjacent block. */
  /*
   * The operations themselves live in `@rescript/engine` (`questionOps.ts`)
   * so that every environment — this panel, the grid, the canvas, the command
   * palette — adds, copies, moves and removes a question the same way. What
   * stays here is only what is the panel's own: which id generator to use,
   * what to focus, what to toast.
   */
  /*
   * FEEDBACK WHERE THE ACTION LANDED (07-10 review, Script UI). Moving or
   * duplicating a question changed the list with nothing to show which card
   * had moved or which was the copy; the card that changed now pulses once
   * and is scrolled into view, and a short toast says what happened.
   */
  const [flashId, setFlashId] = React.useState<string | null>(null);
  const flash = (id: string | null | undefined) => {
    if (!id) return;
    setFlashId(id);
    window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1300);
    window.setTimeout(() => {
      document.querySelector(`[data-testid="qcard"][data-qid="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 30);
  };
  const move = (qid: string, dir: -1 | 1) => {
    let moved = false;
    s.update((d) => { moved = moveQuestionBy(d, qid, dir); });
    if (moved) flash(qid);
  };

  const duplicate = (id: string) => {
    let copy: { id: string; code: string } | null = null;
    s.update((d) => { copy = duplicateQuestion(d, id, uid); });
    const c = copy as { id: string; code: string } | null;
    if (c) { flash(c.id); s.toast(`Duplicated as ${c.code}`); }
  };

  /**
   * DELETING IS A CHANGE TO THE WHOLE SURVEY, so it is shown as one.
   *
   * `referencesTo` finds everything that names this question and says what
   * pruning does to each; the dialog shows that list; confirming runs
   * `pruneReferencesTo` — the same function — inside the same `update`, so
   * the question and every rule that depended on it go in one undo step.
   *
   * Before this, delete removed the question and left the references behind
   * pointing at an id nothing could resolve: the rule rendered as an unset
   * row, so it read as unfinished rather than broken, and the survey silently
   * behaved differently in the field.
   */
  const [pendingDelete, setPendingDelete] = React.useState<
    { id?: string; ids?: string[]; blockId?: string; code: string; refs: QuestionReference[] } | null
  >(null);

  const remove = (id: string) => {
    const q = s.def.questions.find((x) => x.id === id);
    setPendingDelete({ id, code: q?.code ?? "this question", refs: referencesTo(s.def, id) });
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    if (pendingDelete.blockId) {
      confirmDeleteBlock(pendingDelete.blockId, pendingDelete.ids ?? [], pendingDelete.code);
      return;
    }
    const id = pendingDelete.id;
    if (!id) return;
    setPendingDelete(null);
    /* live responses exist: the question is hidden where it stands (store `update` would do the same to a removal) */
    const target = s.def.questions.find((x) => x.id === id);
    if (s.codesFrozen && target && holdsData(target)) {
      s.labelNextEdit(`hide ${pendingDelete.code}`);
      s.update((d) => { const q = d.questions.find((x) => x.id === id); if (q) q.settings = { ...q.settings, hidden: true }; });
      s.noteDataProtected([{ kind: "question", questionId: id, questionCode: target.code, label: target.code }]);
      return;
    }
    s.labelNextEdit(`delete ${pendingDelete.code}`);
    s.update((d) => { removeQuestion(d, id); });
    if (s.selectedQuestionId === id) s.select(null);
  };

  const card = (
    qid: string,
    pageId: string,
    blockId: string,
    indexInPage: number,
    pageSize: number,
    canSplit: boolean,
  ) => {
    const q = s.def.questions.find((x) => x.id === qid);
    if (!q) return null;
    const isSelected = q.id === s.selectedQuestionId;
    /*
     * Closing an open question was reported as impossible: clicking the card
     * re-selected it, so it never collapsed, and the only × on the row is
     * Delete — a tester looking for "close" finds the one button that destroys
     * the question. Now: the header toggles, Done closes, Esc closes, and the
     * block head has its own Close. Delete stays last and stays red.
     */
    const close = () => s.select(null);
    return (
      <div key={q.id}
        className={`card selectable qcard ${isSelected ? "selected" : ""}${flashId === q.id ? " flash" : ""}`}
        data-testid="qcard" data-qid={q.id}
        onClick={() => s.select(isSelected ? null : q.id)}>
        {isSelected && <EscapeCloses onClose={close} />}
        <div className="qlist-item">
          {/* open / close from the keyboard as well as by clicking the card */}
          <button type="button" className="qcard-caret" data-testid="qcard-toggle" aria-expanded={isSelected}
            aria-label={`${isSelected ? "Close" : "Edit"} ${q.code} — ${variantLabelOf(q)}`}
            onClick={(e) => { e.stopPropagation(); s.select(isSelected ? null : q.id); }}>{isSelected ? "▾" : "▸"}</button>
          <strong className="mono">{q.code}</strong>
          {/* the type a programmer chose, by its name — the internal key stays on the element for tools */}
          <span className="qtype-badge" data-key={q.variant?.split(".")[1] ?? q.type} title={`${q.variant ?? q.type}`}>{variantLabelOf(q)}</span>
          <span className={`grow qcard-text${stripHtmlText(q.text) ? "" : " muted is-empty"}`}>
            {stripHtmlText(q.text) || (q.type === "html" ? "No content yet" : "No question text yet")}
          </span>
          {/* what the question is made of, at a glance */}
          {structureOf(q) && <span className="qcard-meta" data-testid="qcard-meta">{structureOf(q)}</span>}
          {q.required && q.type !== "html" && <span className="qcard-req" title="Respondents must answer this question">Required</span>}
          {!isEmptyConditionTree(q.displayLogic) && <span className="chip warn" title="has display logic">DL</span>}
          {q.skipLogic.length > 0 && <span className="chip warn" title="has skip logic">SL</span>}
          {q.carryForward && <span className="chip" title="carry-forward">CF</span>}
          <span className="qcard-actions">
          <button className="btn small" title="Move up" onClick={(e) => { e.stopPropagation(); move(q.id, -1); }}>↑</button>
          <button className="btn small" title="Move down" onClick={(e) => { e.stopPropagation(); move(q.id, 1); }}>↓</button>
          <button className="btn small" title="Duplicate" onClick={(e) => { e.stopPropagation(); duplicate(q.id); }}>⧉</button>
          {blocks.length > 1 && (
            <button className="btn small" data-testid="move-question-btn"
              title="Move this question to another block and position"
              onClick={(e) => { e.stopPropagation(); setMoveFor(q.id); }}>move…</button>
          )}
          {canSplit && indexInPage > 0 && indexInPage < pageSize && (
            <button className="btn small" title="Start a new block here"
              data-testid="split-block" data-command={BLOCK_COMMANDS.SPLIT_BLOCK}
              onClick={(e) => { e.stopPropagation(); splitBlock(pageId, indexInPage); }}>⤵</button>
          )}
          {isSelected && (
            <button className="btn small primary" data-testid="close-question"
              title="Done editing — close this question (Esc)"
              onClick={(e) => { e.stopPropagation(); close(); }}>Done</button>
          )}
          <button className="btn small danger" data-testid="delete-question" title="Delete this question" onClick={(e) => { e.stopPropagation(); remove(q.id); }}>×</button>
          </span>
        </div>
        {isSelected && selected && (
          <div style={{ marginTop: 14 }} onClick={(e) => e.stopPropagation()}>
            <QuestionEditor q={selected} />
            <div className="row qcard-foot">
              <SaveHint />
              <span className="grow" />
              <button className="btn primary" data-testid="close-question-bottom"
                title="Done editing — close this question (Esc)"
                onClick={close}>Done</button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div ref={rootRef} data-testid="questions-panel">
      {pendingDelete && (
        <DeleteQuestionDialog
          code={pendingDelete.code}
          refs={pendingDelete.refs}
          onCancel={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
          hideInstead={(() => { const q = pendingDelete.id ? s.def.questions.find((x) => x.id === pendingDelete.id) : null; return s.codesFrozen && q && !pendingDelete.blockId && holdsData(q) ? DATA_PROTECTION_NOTICE : null; })()}
        />
      )}
      <div className="row" style={{ marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Questions</h2>
        <span className="chip">{s.def.questions.length} question{s.def.questions.length === 1 ? "" : "s"}</span>
        <span className="chip">{blocks.length} block{blocks.length === 1 ? "" : "s"}</span>
        <span className="grow" />
        {/*
          * 2026-11-14: the four actions that stood here (+ Add block, + Add block at…, From another survey,
          * + Add question) are gone — each lives where it is used: + Question / type… / From another survey inside
          * every block, + Add block under the last block, and "add a block before / after" in a block's own menu.
          */}
        {placement && (
          <BlockPlacementDialog def={s.def as never} request={placement} onCancel={() => setPlacement(null)}
            onAdd={(title, pos) => { setPlacement(null); addBlockAt(title, pos); }}
            onMove={(id, pos) => { setPlacement(null); moveBlockToPosition(id, pos); }} />
        )}
        {libraryFor !== null && <LibraryInsertDialog intoBlock={libraryFor || undefined} onClose={() => setLibraryFor(null)} />}
        {pickerAt && (
          <VariantPickerModal
            onPick={(v) => { insertQuestion(pickerAt.pageId, pickerAt.pos, v); setPickerAt(null); }}
            onMode={(m) => { s.update((d) => { m.apply(d.branding as Record<string, unknown>); }); s.toast(m.toast); setPickerAt(null); }}
            onClose={() => setPickerAt(null)} />
        )}
      </div>

      {blocks.map((b, pi) => {
        const isCollapsed = collapsed[b.id];
        const n = b.pages.reduce((t, p) => t + p.node.questionIds.length, 0);
        const multi = b.pages.length > 1;
        return (
        <div key={b.id} className={`block ${isCollapsed ? "collapsed" : ""}`} data-testid="block">
          <div className="block-head">
            <button className="block-toggle" title={isCollapsed ? "Expand block" : "Collapse block"}
              onClick={() => setCollapsed((c) => ({ ...c, [b.id]: !c[b.id] }))}>
              {isCollapsed ? "▸" : "▾"}
            </button>
            <span className="block-badge">BLOCK {pi + 1}</span>
            <input className="input block-title" placeholder="Name this block — e.g. Introduction"
              data-testid="block-title"
              value={b.title ?? ""}
              onChange={(e) => renameBlock(b.id, e.target.value)} />
            <span className="muted block-count">
              {n} question{n === 1 ? "" : "s"}
              {multi && ` · ${b.pages.length} pages`}
            </span>
            {b.title && !blockShowsTitle(b) && (
              <span className="chip" data-testid="block-title-hidden"
                title="Respondents will not see this block's name — change it in the ••• menu">name hidden</span>
            )}
            <button className="btn small" data-testid="block-preview"
              title="Open the real runtime starting at this block — with the latest saved state"
              onClick={() => previewBlock(b.id, b.title || `Block ${pi + 1}`)}>▶ Preview block</button>
            {!isCollapsed && (
              <button className="btn small" data-testid="block-close"
                title="Close this block — collapses it and closes any open question inside"
                onClick={() => {
                  const inside = b.pages.some((p) => p.node.questionIds.includes(s.selectedQuestionId ?? ""));
                  if (inside) s.select(null);
                  setCollapsed((c) => ({ ...c, [b.id]: true }));
                }}>Close</button>
            )}
            <div className="menu-anchor">
              <button className="btn small" data-testid="block-menu"
                onClick={() => setMenuFor(menuFor === b.id ? null : b.id)}>•••</button>
              {menuFor === b.id && (
                <>
                  <div className="menu-scrim" onClick={() => setMenuFor(null)} />
                  <div className="menu" role="menu">
                    <button className="menu-item" disabled={pi === 0}
                      onClick={() => { setMenuFor(null); moveBlock(b.id, -1); }}>↑ Move block up</button>
                    <button className="menu-item" disabled={pi === blocks.length - 1}
                      onClick={() => { setMenuFor(null); moveBlock(b.id, 1); }}>↓ Move block down</button>
                    {/* 2026-11-13: automatic sequential codes for this block (engine autoCode.ts) — off for blocks made before */}
                    <button className="menu-item" data-testid="block-auto-code" disabled={s.codesFrozen}
                      title={s.codesFrozen ? "Codes are frozen once responses exist" : "Codes follow the first question's code (S1 → S2, S3 …) and stay in sequence when questions are added, deleted or moved; logic, piping and calculations follow"}
                      onClick={() => { setMenuFor(null); s.update((d) => { const n = blockIn(d, b.id)?.node as any; if (n) { if (n.autoCode) delete n.autoCode; else n.autoCode = true; } }); }}>
                      {(b.node as any).autoCode ? "Question codes: automatic — switch to manual" : "Question codes: manual — switch to automatic"}</button>
                    <button className="menu-item" data-testid="move-block-to"
                      onClick={() => { setMenuFor(null); setPlacement({ mode: "move", blockId: b.id, title: b.title || `Block ${pi + 1}` }); }}>⇅ Move block to…</button>
                    <button className="menu-item" data-testid="add-block-before"
                      onClick={() => { setMenuFor(null); addBlockAt("", { at: "before", block: b.id }); }}>＋ Add a block before this one</button>
                    <button className="menu-item" data-testid="add-block-after"
                      onClick={() => { setMenuFor(null); addBlockAt("", { at: "after", block: b.id }); }}>＋ Add a block after this one</button>
                    <button className="menu-item"
                      data-command={BLOCK_COMMANDS.DUPLICATE_BLOCK} data-testid="duplicate-block"
                      onClick={() => { setMenuFor(null); duplicateBlock(b.id); }}>⧉ Duplicate block</button>
                    <div className="menu-sep" />
                    <div className="menu-label">Block name for respondents</div>
                    {([
                      [undefined, `Survey default (${surveyShowsTitles ? "shown" : "hidden"})`],
                      [true, "Always shown"],
                      [false, "Always hidden"],
                    ] as [boolean | undefined, string][]).map(([v, label]) => {
                      const cur = (b.node as any).showTitle as boolean | undefined;
                      return (
                        <button key={String(v)} className="menu-item" role="menuitemradio"
                          aria-checked={cur === v}
                          data-testid={`block-title-${v === undefined ? "inherit" : v ? "show" : "hide"}`}
                          onClick={() => { setMenuFor(null); setBlockShowTitle(b.id, v); }}>
                          {cur === v ? "● " : "○ "}{label}
                        </button>
                      );
                    })}
                    {pi > 0 && blocks[pi - 1].parent === b.parent && (
                      <button className="menu-item"
                        data-command={BLOCK_COMMANDS.MERGE_BLOCK_UP} data-testid="merge-block-up"
                        onClick={() => { setMenuFor(null); mergeUp(b.id); }}>⇧ Merge into block above</button>
                    )}
                    <div className="menu-sep" />
                    <button className="menu-item" data-testid="block-media-toggle"
                      onClick={() => { setMenuFor(null); setMediaFor(mediaFor === b.id ? null : b.id); }}>
                      🖼 {(b.node as any).mediaUrl ? "Edit block media" : "Add block media (image / video / URL)"}
                    </button>
                    <div className="menu-sep" />
                    <button className="menu-item danger"
                      data-command={BLOCK_COMMANDS.DELETE_BLOCK} data-testid="delete-block"
                      onClick={() => { setMenuFor(null); deleteBlock(b.id); }}>Delete block…</button>
                  </div>
                </>
              )}
            </div>
          </div>

          {(mediaFor === b.id || (!isCollapsed && (b.node as any).mediaUrl)) && (
            <div className="block-media-row" data-testid="block-media-row" style={{ padding: "6px 12px 2px" }}>
              <MediaUrlInput compact testId="block-media" label="Block media — shown under the block name"
                value={(b.node as any).mediaUrl}
                onChange={(v) => setBlockMedia(b.id, v)} />
            </div>
          )}
          {!isCollapsed && (
            <div className="block-body">
              {n === 0 && (
                <>
                  <div className="block-empty">This block has no questions yet.</div>
                  {/* the same control as between questions, so adding the first
                      one and adding the tenth look and behave identically */}
                  <InsertBar
                    onQuestion={() => insertQuestion(b.pages[0].node.id, 0)}
                    onPick={() => setPickerAt({ pageId: b.pages[0].node.id, pos: 0 })}
                    onLibrary={() => setLibraryFor(b.id)} />
                </>
              )}
              {b.pages.map((pg, pgi) => {
                const ids: string[] = pg.node.questionIds;
                return (
                <React.Fragment key={pg.node.id}>
                  {/* a page break, drawn as the boundary it is */}
                  {pgi > 0 && (
                    <div className="page-break" data-testid="page-break">
                      <span className="pb-line" />
                      <span className="pb-label">PAGE BREAK</span>
                      <button className="btn small" title="Move the break up one question"
                        onClick={() => movePageBreak(b.id, pgi - 1, -1)}>↑</button>
                      <button className="btn small" title="Move the break down one question"
                        onClick={() => movePageBreak(b.id, pgi - 1, 1)}>↓</button>
                      <button className="btn small" data-testid="break-to-block" data-command={BLOCK_COMMANDS.SPLIT_BLOCK_AT_BREAK}
                        title="Make this page and everything below it a separate block"
                        onClick={() => splitBlockAtBreak(b.id, pgi - 1)}>split block</button>
                      <button className="btn small danger" data-testid="remove-page-break" data-command={BLOCK_COMMANDS.REMOVE_PAGE_BREAK}
                        title="Remove this break — the two pages become one"
                        onClick={() => removePageBreak(b.id, pgi - 1)}>×</button>
                      <span className="pb-line" />
                    </div>
                  )}
                  {multi && (
                    <div className="page-row">
                      <span className="page-badge" data-testid="page-badge">PAGE {pgi + 1}</span>
                      <input className="input page-title" placeholder="Page heading (optional)"
                        value={pg.node.title ?? ""}
                        onChange={(e) => renamePage(b.id, pgi, e.target.value)} />
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        {ids.length} question{ids.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  )}
                  {ids.map((qid, k) => (
                    <React.Fragment key={qid}>
                      {card(qid, pg.node.id, b.id, k, ids.length, !multi)}
                      <InsertBar
                        onQuestion={() => insertQuestion(pg.node.id, k + 1)}
                        onPick={() => setPickerAt({ pageId: pg.node.id, pos: k + 1 })}
                        onPageBreak={k + 1 < ids.length
                          ? () => addPageBreak(pg.node.id, k + 1)
                          : undefined}
                        /* at the end of the block: one place per block, beside + Question and type… */
                        onLibrary={pgi === b.pages.length - 1 && k === ids.length - 1 ? () => setLibraryFor(b.id) : undefined} />
                    </React.Fragment>
                  ))}
                </React.Fragment>
                );
              })}
            </div>
          )}
        </div>
        );
      })}

      <button className="btn add-block-btn" onClick={addBlock}
        data-testid="add-block-footer" data-command={BLOCK_COMMANDS.ADD_BLOCK}>+ Add block</button>

      {unplaced.length > 0 && (
        <div className="block warn-block">
          <div className="block-head">
            <span className="block-badge" style={{ background: "var(--amber)" }}>NOT IN ANY BLOCK</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              these never display — move them into a block
            </span>
          </div>
          <div className="block-body">
            {unplaced.map((q) => (
              <div key={q.id} className="row" style={{ gap: 6, alignItems: "stretch" }}>
                <div style={{ flex: 1 }}>{card(q.id, "", "", 0, 0, false)}</div>
                {blocks.length > 0 && (
                  <select className="select" style={{ width: 150, alignSelf: "center" }}
                    value="" onChange={(e) => { if (e.target.value) moveQuestionToBlock(q.id, e.target.value); }}>
                    <option value="">move into…</option>
                    {blocks.map((b, i) => (
                      <option key={b.id} value={b.id}>
                        Block {i + 1}{b.title ? ` — ${b.title}` : ""}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {moveFor && <MoveQuestionModal qid={moveFor} onClose={() => setMoveFor(null)} />}
      {previewBlockModal}

      {s.def.questions.length === 0 && blocks.length === 0 && (
        <p className="muted">Start by adding a block, then put questions inside it.</p>
      )}
    </div>
  );
}

export function flattenPages(flow: any[]): { id: string; questionIds: string[]; title?: string }[] {
  const out: any[] = [];
  const walk = (nodes: any[]) => {
    for (const n of nodes) {
      if (n.type === "page") out.push(n);
      if (n.children) walk(n.children);
      if (n.branches) for (const b of n.branches) walk(b.children);
      if (n.otherwise) walk(n.otherwise);
    }
  };
  walk(flow);
  return out;
}

/**
 * THE OPEN-END RESPONSE FIELD, IN THE BUILDER (2026-11-07, Excel item 3).
 *
 * The box the respondent will type into, drawn the way the chosen type draws it — one line, several lines, an essay
 * area, a masked password field — with the Pre-Text / Post-Text beside it, and the field's piped starting value
 * (with how many pipes it holds). The builder controls never reach the respondent: the runtime draws only the box,
 * its placeholder and the author's text.
 */
function OpenEndResponseField({ q, patchSettings }: { q: Question; patchSettings(p: Record<string, unknown>): void }) {
  const s = useStudio();
  const essay = q.variant === "text.essay";
  const masked = !!q.settings.masked;
  const affixOn = q.settings.affixText != null;
  const side = q.settings.affixSide ?? "left";
  const pipes = (String(q.settings.defaultValue ?? "").match(/\{\{[^}]+\}\}/g) ?? []).length;
  const box = q.type === "long_text"
    ? <textarea className="ta" disabled rows={essay ? 6 : 3} placeholder={q.settings.placeholder ?? (essay ? "A detailed answer…" : "A longer answer…")} data-testid="oe-preview-input" style={{ width: "100%" }} />
    : <input className="input" disabled type={masked ? "password" : "text"} value={masked ? "secret" : ""} placeholder={q.settings.placeholder ?? "A short answer…"} data-testid="oe-preview-input" style={{ flex: 1, minWidth: 120 }} />;
  return (
    <div className="card" style={{ padding: 10, margin: "6px 0 10px", maxWidth: 560 }} data-testid="oe-response-field">
      <div className="flabel" style={{ marginTop: 0 }}>Response field{masked ? " · masked" : ""}{essay ? " · essay" : ""}</div>
      <div className="row" style={{ gap: 6, alignItems: q.type === "long_text" ? "flex-start" : "center", flexDirection: q.type === "long_text" ? "column" : "row" }}>
        {affixOn && side === "left" && <span className="chip" data-testid="oe-preview-pre">{q.settings.affixText || "pre-text"}</span>}
        {box}
        {affixOn && side === "right" && <span className="chip" data-testid="oe-preview-post">{q.settings.affixText || "post-text"}</span>}
      </div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginTop: 8 }}>
        <label className="row" style={{ gap: 6, fontSize: 13 }}>
          <input type="checkbox" data-testid="oe-affix-toggle" checked={affixOn}
            onChange={(e) => patchSettings(e.target.checked ? { affixText: "", affixSide: undefined } : { affixText: undefined, affixSide: undefined })} />
          Pre-Text / Post-Text
        </label>
        {affixOn && (
          <>
            <label className="f" style={{ width: 130, marginBottom: 0 }}><span>Position</span>
              <select className="select" data-testid="oe-affix-position" value={side}
                onChange={(e) => patchSettings({ affixSide: e.target.value === "right" ? "right" : undefined })}>
                <option value="left">Pre-Text (before)</option>
                <option value="right">Post-Text (after)</option>
              </select></label>
            <label className="f grow" style={{ minWidth: 160, marginBottom: 0 }}><span>Text</span>
              <input className="input" data-testid="oe-affix-text" placeholder={side === "left" ? "https://www." : "USD"} value={q.settings.affixText ?? ""}
                onChange={(e) => patchSettings({ affixText: e.target.value })} /></label>
          </>
        )}
      </div>
      <div style={{ marginTop: 8 }}>
        <DefaultValueBox def={s.def} q={q} value={q.settings.defaultValue} label={`Starting value (piping)${pipes ? ` · ${pipes} pipe${pipes === 1 ? "" : "s"}` : ""}`}
          testId="oe-default-value" onChange={(next) => patchSettings({ defaultValue: next })} />
      </div>
    </div>
  );
}
