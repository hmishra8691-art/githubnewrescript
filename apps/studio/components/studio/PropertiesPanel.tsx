"use client";
import { CountInput } from "./CountInput";
import React from "react";
import type { Question, ValidationRule, SkipRule, ListOperation, ListSource } from "@rescript/schema";
import { LIST_RULE_TOOLS, headerRepeatApplies, gridAxes, displayedListCanVary, carryForwardDestinations, normalizeCarryForwardInto, validateExpression, lintPipingTokens, lintQuestionLogic, listOperationSummary, hasOptionGroups, PROBE_TYPES, lintProbeQuestion, shapeHasAxis, staleFields, migrateQuestionType, escapeHtml, sanitizeHtml, PIPE_TOKEN_RE, parsePipeBody, describePipeToken, questionOffersSpeechInput, conditionSummary, stripHtmlText, codeGate, suggestListSource, normaliseCountries } from "@rescript/engine";
import { isEmptyConditionTree, resolveVariant, effectiveCapabilities, allowedValidationKinds, LIST_OP_LABELS, LIST_OPS_WITH_SOURCES, effectiveResponseModel } from "@rescript/schema";
import { useStudio, selectedQuestion, uid } from "./store";
import { DefaultValueBox } from "./DefaultValueBox";
import { useCanvas } from "../canvas/CanvasContext";
import { ElementPanel } from "../canvas/ElementPanel";
import { OptionalCondition, ConditionEditor, newConditionGroup } from "./ConditionBuilder";
import { LogicDialog, WorkspaceSummary, useCompactLogic, CompactLogicScope } from "./LogicDialog";
import { RandomizeAxes } from "./RandomizeAxes";
import { LoopScopeProvider, loopsAroundQuestion } from "./loopScope";
import { MaskingBuilder, PunchRules } from "./MaskingBuilder";
import { QualitySettings } from "./QualitySettings";
import { AssessmentSettingsCard } from "./AssessmentSettingsCard";
import { GamificationSettingsCard } from "./GamificationSettingsCard";
import { ResearchDesignEditor } from "./ResearchDesignEditor";
import { OptionGroupsEditor } from "./OptionGroupsEditor";
import { TimerEditor } from "./TimerEditor";
import { AnswerListOverview } from "./AnswerListOverview";
import { CollapsibleSection } from "./CollapsibleSection";
import { HeaderRepeatEditor } from "./HeaderRepeatEditor";
import { QuestionAnalysisSection } from "./QuestionAnalysisSection";
import { UxItemsEditor, uxItemsFor } from "./UxItemsEditor";
import { InlineRichText, RichTextEditor } from "./RichTextEditor";
import { AiQuestionSection } from "./AiQuestionSection";
import { AssessmentQuestionSection } from "./AssessmentQuestionSection";
import { CodeEditor } from "./code/CodeEditor";
import { ComponentKitSection } from "./ComponentKitSection";
import { useScriptTools } from "./code/ScriptTools";
import { DynamicLogicEditor } from "./DynamicLogicEditor";
import { ScriptHealthChip } from "./ScriptHealth";

/** Context-aware validation (req §6/§19): only offer rules that make sense
 *  for the question type. */
export function validationKindsFor(qtype: string): ValidationRule["kind"][] {
  // "condition" (the Universal Logic Engine's Visual/Expression builder) is
  // meaningful for every question type — unlike e.g. sum_equals, which only
  // makes sense for allocation — so every branch below gets it appended.
  if (["multi_select", "multi_dropdown", "image_select"].includes(qtype))
    return ["required", "min_selections", "max_selections", "custom_expression", "condition"];
  if (["numeric", "slider", "nps", "matrix_numeric"].includes(qtype))
    return ["required", "min_value", "max_value", "integer", "custom_expression", "condition"];
  if (["open_text", "long_text", "text_list"].includes(qtype))
    return ["required", "min_length", "max_length", "length_range", "email", "phone", "us_state", "zip", "date_format", "number_only", "text_only", "url", "pattern", "custom_expression", "custom_script", "condition"];
  if (qtype === "numeric_list")
    return ["required", "min_value", "max_value", "integer", "custom_expression", "condition"];
  if (qtype === "allocation")
    return ["required", "sum_equals", "sum_max", "sum_min", "custom_expression", "condition"];
  if (qtype === "date") // (a date-and-time is the `datetime.datetime` variant of `date`, not a type)
    return ["required", "date_min", "date_max", "custom_expression", "custom_script", "condition"];
  if (["single_select", "dropdown", "time", "ranking", "image_ranking"].includes(qtype))
    return ["required", "custom_expression", "custom_script", "condition"];
  if (qtype === "composite" || qtype === "custom_table")
    return ["required", "min_selections", "max_selections",
      "column_sum_equals", "column_sum_max", "column_sum_min", "custom_expression", "custom_script", "condition"];
  if (qtype.startsWith("matrix"))
    return ["required", "min_selections", "max_selections", "custom_expression", "custom_script", "condition"];
  return VALIDATION_KINDS.map((k) => k.value);
}

/**
 * `numeric: true` marks a kind whose value is a COUNT OR A LENGTH.
 *
 * Every kind shared one free-text box, so "min length" happily accepted
 * "three" and stored it as a string; the engine then coerced it with
 * `Number(rule.value)`, got NaN, and the rule quietly never fired. The
 * September review reported that twice — once for selections, once for
 * lengths — as "it is not clear whether these fields accept only numeric
 * values", which is the polite version of "this validation does nothing".
 */
const VALIDATION_KINDS: { value: ValidationRule["kind"]; label: string; hasValue: boolean; numeric?: boolean }[] = [
  { value: "required", label: "required", hasValue: false },
  { value: "min_value", label: "min value", hasValue: true, numeric: true },
  { value: "max_value", label: "max value", hasValue: true, numeric: true },
  { value: "min_length", label: "min length", hasValue: true, numeric: true },
  { value: "max_length", label: "max length", hasValue: true, numeric: true },
  { value: "min_selections", label: "min selections", hasValue: true, numeric: true },
  { value: "max_selections", label: "max selections", hasValue: true, numeric: true },
  { value: "sum_equals", label: "sum equals", hasValue: true, numeric: true },
  { value: "sum_max", label: "sum ≤", hasValue: true, numeric: true },
  { value: "sum_min", label: "sum ≥", hasValue: true, numeric: true },
  { value: "pattern", label: "regex pattern", hasValue: true },
  { value: "email", label: "email", hasValue: false },
  /* format checks that know what they are checking — `phone` and `zip` read
     the question's country setting, so the author picks a country rather
     than writing a regex per market */
  { value: "phone", label: "phone number", hasValue: false },
  { value: "url", label: "web address", hasValue: false },
  { value: "zip", label: "postal code", hasValue: false },
  /* open-end content types and the character range (2026-11-07, Excel item 3) */
  { value: "us_state", label: "US state", hasValue: false },
  { value: "date_format", label: "date format", hasValue: false },
  { value: "number_only", label: "number", hasValue: false },
  { value: "text_only", label: "text only", hasValue: false },
  { value: "length_range", label: "character range", hasValue: false },
  { value: "date_min", label: "date on or after", hasValue: true },
  { value: "date_max", label: "date on or before", hasValue: true },
  { value: "column_sum_equals", label: "column total =", hasValue: true },
  { value: "column_sum_max", label: "column total ≤", hasValue: true },
  { value: "column_sum_min", label: "column total ≥", hasValue: true },
  { value: "integer", label: "whole number", hasValue: false },
  { value: "custom_expression", label: "expression (calc DSL)", hasValue: true },
  { value: "custom_script", label: "script (by name)", hasValue: true },
  { value: "condition", label: "condition (visual/expression)", hasValue: false },
];

/** the open-end rule menu, grouped as the Excel brief lists it (2026-11-07, item 3) */
const TEXT_GROUPS: { label: string; kinds: ValidationRule["kind"][] }[] = [
  { label: "Length", kinds: ["min_length", "max_length", "length_range"] },
  { label: "Content type", kinds: ["email", "phone", "us_state", "zip", "date_format", "number_only", "text_only", "url"] },
  { label: "Custom", kinds: ["pattern", "custom_expression", "custom_script", "condition", "required"] },
];
const TEXT_KIND_LABEL: Partial<Record<ValidationRule["kind"], string>> = {
  min_length: "Minimum length", max_length: "Maximum length", length_range: "Character range",
  email: "Email address", phone: "Phone number", us_state: "US state", zip: "Postal / ZIP code", date_format: "Date format",
  number_only: "Number", text_only: "Text only", url: "URL", pattern: "Custom — regex pattern", custom_expression: "Custom — expression",
  custom_script: "Custom — script", condition: "Custom — condition", required: "Required",
};

/** What the value box is asking for, per kind — a hint beats a guess. */
const VALUE_HINT: Partial<Record<ValidationRule["kind"], string>> = {
  date_min: "2026-01-01, or a variable holding a date",
  date_max: "2026-12-31, or a variable holding a date",
  column_sum_equals: "100",
  column_sum_max: "100",
  column_sum_min: "0",
  custom_script: "the script's name",
  custom_expression: "value > 0",
  pattern: "^[A-Z]{2}\\d{4}$",
};

/**
 * THE MESSAGE, AS THE RESPONDENT WILL SEE IT.
 *
 * Piping cannot be resolved here — at design time there are no answers — so
 * inventing one would be a preview of a survey nobody is taking. Each token
 * is shown as the thing it will become ("Q5 · the answer") in the same chip
 * the editor uses, which is a true statement about the message; a made-up
 * "42" would not be.
 */
function messagePreviewHtml(html: string): string {
  return sanitizeHtml(html).replace(PIPE_TOKEN_RE, (whole, raw: string) => {
    const token = parsePipeBody(String(raw), whole);
    /* the same chip the editor draws, so a token looks the same in both */
    return `<span class="pipe-chip" data-preview-token="1">${escapeHtml(token ? describePipeToken(token) : String(raw))}</span>`;
  });
}

/**
 * The validation message field: a rich editor over the same string the plain
 * input used to write.
 *
 * ## Why editing converts the rule to markup
 *
 * A message stored before this existed is plain text and stays plain text —
 * `messageFormat` is absent and the runtime escapes it, so "Please enter a
 * value < 100" keeps its `<`. Loading that string into a contentEditable
 * means escaping it first, and once escaped it cannot be stored back as
 * plain text without un-escaping it again and guessing which `&lt;` the
 * author typed and which the browser added.
 *
 * So the moment a message is edited HERE it becomes markup, and the flag is
 * set. That is a real conversion and it happens exactly when the author
 * chose this editor — not when the panel is merely opened, which is why a
 * commit that changes nothing is dropped below rather than written back.
 *
 * ## Sizing (Sept 21 fix)
 *
 * This used to be `InlineRichText` at its default one-line size — the same
 * component an option label uses, correctly, because a label is one line.
 * A validation message is not: it can carry a full sentence of formatting
 * and a piped answer, and the September review called the box it lived in
 * "far too small" — not a cosmetic complaint, a "cannot see what I'm
 * writing" one. The root cause was the component, not its CSS: `multiline`
 * (added to `InlineRichText` alongside this) is what actually changes, so
 * every other caller of that component — options, rows, columns — is
 * untouched. This field also gets a "Text editor" button straight to
 * `ValidationMessageModal`, a full-size workspace for anything longer.
 */
function ValidationMessageField({ value, format, questionId, onChange }: {
  value: string | undefined;
  format: "text" | "html" | undefined;
  questionId: string;
  onChange(next: { message?: string; messageFormat?: "html" }): void;
}) {
  const shown = format === "html" ? (value ?? "") : escapeHtml(value ?? "");
  const [expanded, setExpanded] = React.useState(false);
  /*
   * Shared by the inline box and the modal: `InlineRichText` commits on
   * blur whether or not anything changed, so without the equality guard a
   * programmer who clicked into the field and out again — or opened the
   * modal and closed it without typing — would silently convert a
   * plain-text message to markup and dirty the draft.
   */
  const commitIfChanged = React.useCallback((html: string) => {
    if (html === shown) return;
    const trimmed = html.trim();
    onChange(trimmed
      ? { message: trimmed, messageFormat: "html" }
      : { message: undefined, messageFormat: undefined });
  }, [shown, onChange]);

  return (
    <div className="vm-field" data-testid="validation-message-field">
      <div className="vm-field-head">
        <span className="vm-field-label">Message</span>
        <button type="button" className="btn small" data-testid="validation-message-expand"
          title="Open a larger editing workspace"
          onClick={() => setExpanded(true)}>
          ⤢ Text editor
        </button>
      </div>
      <InlineRichText
        value={shown}
        questionId={questionId}
        testId="validation-message"
        placeholder="message (optional) — format it, or pipe an answer in"
        className="grow"
        multiline
        onChange={commitIfChanged}
      />
      {expanded && (
        <ValidationMessageModal
          value={shown}
          questionId={questionId}
          onCancel={() => setExpanded(false)}
          onSave={(html) => { commitIfChanged(html); setExpanded(false); }}
        />
      )}
    </div>
  );
}

/**
 * THE LARGE EDITOR — the same rich text engine as question text
 * (`RichTextEditor`: toolbar, Visual/HTML modes, media, piping), at a size
 * that treats a validation message as the sentence-or-two of real prose it
 * usually is rather than a table cell.
 *
 * Editing here is a draft until Save: the surface is controlled by local
 * `draft` state, seeded from the current message on open, and only reaches
 * the rule (via `onSave`) on an explicit click — Cancel, the backdrop, or
 * Escape all discard it. That is the one behavioral difference from the
 * inline box, which commits on blur; a modal invites longer edits, and
 * losing an in-progress edit to a stray click outside it would be worse
 * than losing one to a stray blur.
 */
function ValidationMessageModal({ value, questionId, onCancel, onSave }: {
  /** already the shown/editable HTML — escaped plain text, or real markup */
  value: string;
  questionId: string;
  onCancel(): void;
  onSave(html: string): void;
}) {
  const [draft, setDraft] = React.useState(value);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="modal-back" onClick={onCancel} data-testid="validation-message-modal">
      <div className="modal vm-modal" role="dialog" aria-modal="true" aria-label="Edit validation message"
        onClick={(e) => e.stopPropagation()}>
        <h2>Edit validation message</h2>
        <RichTextEditor
          value={draft}
          onChange={setDraft}
          questionId={questionId}
          placeholder="message (optional) — format it, or pipe an answer in"
        />
        <div className="vm-preview" data-testid="validation-message-modal-preview">
          <span className="vm-preview-label">Respondent sees</span>
          <div className="rs-error-msg rs-error-rich" dangerouslySetInnerHTML={{ __html: messagePreviewHtml(draft) }} />
        </div>
        <div className="row vm-modal-actions">
          <button type="button" className="btn" data-testid="validation-message-modal-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn primary" data-testid="validation-message-modal-save"
            onClick={() => onSave(draft)}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

/** a validation rule in words, for the inline strip */
function validationRuleText(v: ValidationRule, def: Parameters<typeof conditionSummary>[0]): string {
  const kind = VALIDATION_KINDS.find((k) => k.value === v.kind);
  const base = v.kind === "length_range" ? `character range ${(v.value as { min?: number })?.min ?? 0}–${(v.value as { max?: number })?.max ?? "∞"}`
    : v.kind === "date_format" ? `date as ${typeof v.value === "string" && v.value ? v.value : "MM/DD/YYYY"}`
    : kind?.hasValue ? `${kind.label} ${String(v.value ?? "")}`.trim() : (kind?.label ?? v.kind);
  const check = v.kind === "condition" && v.check ? ` — invalid when ${conditionSummary(def, v.check)}` : "";
  const when = v.when ? ` (only when ${conditionSummary(def, v.when)})` : "";
  return `${base}${check}${when}${v.severity === "warning" ? " · warns" : ""}`;
}

/** what blocks Save in the validation workspace: a rule missing the value its kind needs */
function validationRulesProblem(rules: ValidationRule[]): string | null {
  for (let i = 0; i < rules.length; i++) {
    const kind = VALIDATION_KINDS.find((k) => k.value === rules[i].kind);
    if (kind?.hasValue && (rules[i].value === undefined || rules[i].value === "")) return `Rule ${i + 1}: “${kind.label}” needs a value`;
    if (rules[i].kind === "length_range") {
      const r = (rules[i].value ?? {}) as { min?: number; max?: number };
      if (r.min == null && r.max == null) return `Rule ${i + 1}: a character range needs a minimum or a maximum`;
      if (r.min != null && r.max != null && r.min > r.max) return `Rule ${i + 1}: the minimum is larger than the maximum`;
    }
  }
  return null;
}

function ValidationEditor({ q, patch }: { q: Question; patch(p: Partial<Question>): void }) {
  const s = useStudio();
  const [open, setOpen] = React.useState(false);
  const compact = useCompactLogic();
  const rules = q.validation ?? [];
  return (
    <div>
      <WorkspaceSummary count={rules.length} onOpen={() => setOpen(true)} testId="validation-strip"
        openLabel={rules.length ? "Edit logic" : "Add logic"}>
        {rules.map((v, i) => (
          <span key={i} className="ld-rule-strip" data-testid="validation-rule-sentence">
            <span className="ld-rule-n">{i + 1}.</span>
            <span>{validationRuleText(v, s.def)}</span>
          </span>
        ))}
      </WorkspaceSummary>
      {!compact && (
        <div style={{ marginTop: 8 }}>
          <ValidationRulesList q={q} rules={rules} onChange={(validation) => patch({ validation })} />
        </div>
      )}
      {/*
        * WHERE THE MESSAGES GO — one setting for the question, not one per
        * rule. They share a single `role="alert"` region so a screen reader
        * announces them as one group belonging to this question; splitting
        * them across two places would mean two regions and an
        * `aria-describedby` that can only point at one of them.
        * (A question setting, not a rule — so it stays inline and is not in the workspace.)
        */}
      <label className="f" style={{ marginTop: 10, maxWidth: 320 }}>
        <span>Message position</span>
        <select className="select" data-testid="validation-position"
          title="Where this question's validation messages appear"
          value={q.settings.validationPosition ?? ""}
          onChange={(e) => patch({
            settings: {
              ...q.settings,
              validationPosition: e.target.value === "" ? undefined : (e.target.value as "above" | "below"),
            },
          })}>
          <option value="">Default — below the question</option>
          <option value="above">Above the question</option>
          <option value="below">Below the question</option>
        </select>
      </label>
      {open && (
        <LogicDialog<ValidationRule[]>
          title="Validation rules" subject={subjectOf(q)}
          description={`The answer to ${q.code} is accepted only when every rule below holds. Each rule can carry its own message and can be checked only under a condition.`}
          value={rules} validate={validationRulesProblem}
          onSave={(validation) => { s.labelNextEdit?.("edit validation rules"); patch({ validation }); }}
          onClose={() => setOpen(false)}>
          {(draft, setDraft) => <ValidationRulesList q={q} rules={draft} onChange={setDraft} inWorkspace />}
        </LogicDialog>
      )}
    </div>
  );
}

/**
 * The validation rules themselves — inline and in the workspace, over a plain
 * `rules` + `onChange` pair (the dialog's draft is just another caller).
 */
function ValidationRulesList({ q, rules, onChange, inWorkspace }: {
  q: Question; rules: ValidationRule[]; onChange(rules: ValidationRule[]): void; inWorkspace?: boolean;
}) {
  const s = useStudio();
  const patch = (p: { validation: ValidationRule[] }) => onChange(p.validation);
  /* the list this component edits — `q.validation` is the SAVED list, which in the workspace lags the draft */
  q = { ...q, validation: rules };
  const qVariant = resolveVariant(q.variant);
  const allowed = allowedValidationKinds(
    qVariant?.validations,
    validationKindsFor(q.type),
  ) as ValidationRule["kind"][];
  /*
   * A date is bounded by date on every presentation of it — Date Picker,
   * Calendar, Month/Year, Date & Time (audit 2026-10-16, QT-12). The variants
   * declare only "required", which hid the two rules the engine has always
   * checked on a date answer.
   */
  if (q.type === "date") allowed.push("date_min", "date_max");
  /* open ends get the Excel brief's categories (TEXT_GROUPS), even when an older variant declares fewer kinds */
  const textual = ["open_text", "long_text"].includes(q.type);
  if (textual) for (const k of TEXT_GROUPS.flatMap((g) => g.kinds)) if (!allowed.includes(k)) allowed.push(k);
  const kinds = VALIDATION_KINDS.filter((k) => allowed.includes(k.value));
  /* a bound in the unit the answer is stored in */
  const hintFor = (kind: ValidationRule["kind"]): string =>
    qVariant?.id === "numeric.duration" && (kind === "min_value" || kind === "max_value") ? "seconds — 3600 = 1 h"
      : qVariant?.id === "datetime.datetime" && (kind === "date_min" || kind === "date_max") ? "2026-01-01 or 2026-01-01T09:00"
        : VALUE_HINT[kind] ?? "";
  return (
    <div>
      {q.validation.map((v, i) => {
        const kind = VALIDATION_KINDS.find((k) => k.value === v.kind);
        /*
         * `q` is the third argument, and leaving it off is what made this
         * warn about correct tokens: without the question, the linter cannot
         * know which loop this message sits inside, so `{{loop.Category}}`
         * — legal on a question inside that loop — was reported as an
         * unknown reference every time.
         */
        const pipingIssues = v.message ? lintPipingTokens(s.def, v.message, q) : [];
        return (
          /*
            * A plain-condition rule (kind:"condition") needs room below the
            * top line for the shared visual/expression builder — the same
            * card-per-rule shape SkipLogicEditor already uses for exactly
            * this reason, so every logic-editing surface reads the same way.
            */
          <div key={i} className="card" data-testid="validation-rule" style={{ padding: 10, marginBottom: 6 }}>
            <div className="opt-row">
              {inWorkspace && <span className="flabel" style={{ margin: 0, flex: "0 0 auto" }}>RULE {i + 1}</span>}
              <select className="select" style={{ width: 130 }} value={v.kind}
                onChange={(e) => patch({
                  validation: q.validation.map((x, j) => (j === i ? { ...x, kind: e.target.value as any } : x)),
                })}>
                {/* keep an already-set kind visible even if not offered for this type */}
                {textual ? (
                  /* open ends: the five categories of the Excel brief — length, character range, content type, custom */
                  TEXT_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.kinds.filter((k) => kinds.some((x) => x.value === k) || k === v.kind).map((k) => <option key={k} value={k}>{TEXT_KIND_LABEL[k] ?? VALIDATION_KINDS.find((x) => x.value === k)?.label ?? k}</option>)}
                    </optgroup>
                  ))
                ) : (kinds.some((k) => k.value === v.kind) ? kinds : [kind!, ...kinds]).map((k) => (
                  <option key={k.value} value={k.value}>{k.label}</option>
                ))}
              </select>
              {v.kind === "length_range" && (
                <span className="row" style={{ gap: 4 }} data-testid="validation-range">
                  <input className="input" type="number" min={0} style={{ width: 80 }} placeholder="min" data-testid="validation-range-min"
                    value={(v.value as { min?: number } | undefined)?.min ?? ""}
                    onChange={(e) => patch({ validation: q.validation.map((x, j) => (j === i ? { ...x, value: { ...((x.value as object) ?? {}), min: e.target.value === "" ? undefined : Number(e.target.value) } } : x)) })} />
                  <span className="muted">to</span>
                  <input className="input" type="number" min={0} style={{ width: 80 }} placeholder="max" data-testid="validation-range-max"
                    value={(v.value as { max?: number } | undefined)?.max ?? ""}
                    onChange={(e) => patch({ validation: q.validation.map((x, j) => (j === i ? { ...x, value: { ...((x.value as object) ?? {}), max: e.target.value === "" ? undefined : Number(e.target.value) } } : x)) })} />
                  <span className="muted">characters</span>
                </span>
              )}
              {v.kind === "date_format" && (
                <select className="select" style={{ width: 140 }} data-testid="validation-date-format" value={typeof v.value === "string" && v.value ? v.value : "MM/DD/YYYY"}
                  onChange={(e) => patch({ validation: q.validation.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })}>
                  {["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD", "DD.MM.YYYY", "MM-DD-YYYY"].map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              )}
              {kind?.hasValue && (
                <input className="input grow mono"
                  /* A regex needs room to be read back. This shared box was
                     sized for "3" and the review could not see a pattern well
                     enough to check it. */
                  style={v.kind === "pattern" ? { minWidth: 280, flexBasis: 280 } : undefined}
                  type={kind.numeric ? "number" : "text"}
                  inputMode={kind.numeric ? "numeric" : undefined}
                  min={kind.numeric ? 0 : undefined}
                  value={String(v.value ?? "")}
                  placeholder={hintFor(v.kind)}
                  data-testid="validation-value"
                  onChange={(e) => patch({
                    /*
                     * A counting rule stores a NUMBER. It used to store the
                     * text of the box whatever the kind, so `min_length: "3"`
                     * worked by coincidence (`Number("3")`) and
                     * `min_length: "three"` became NaN and never fired.
                     */
                    validation: q.validation.map((x, j) => (j === i
                      ? { ...x, value: kind.numeric
                          ? (e.target.value === "" ? undefined : Number(e.target.value))
                          : e.target.value }
                      : x)),
                  })} />
              )}
              {/* which column a column-total rule adds up; blank = every column */}
              {v.kind.startsWith("column_sum") && (
                <select className="select" style={{ width: 120 }} value={v.ref ?? ""}
                  data-testid="validation-column"
                  title="Which column to total — every column when left blank"
                  onChange={(e) => patch({
                    validation: q.validation.map((x, j) => (j === i ? { ...x, ref: e.target.value || undefined } : x)),
                  })}>
                  <option value="">every column</option>
                  {q.columns.map((c) => <option key={c.id} value={c.id}>{c.label || c.id}</option>)}
                </select>
              )}
              {/*
                * Blocks, or only warns. A soft check is how a researcher says
                * "that is unusual, look again" without making a legitimate
                * answer impossible to give — the respondent sees it once and
                * the next click goes through.
                */}
              <select className="select" style={{ width: 92 }} value={v.severity ?? "error"}
                data-testid="validation-severity"
                title="Blocks the page, or shows a message and lets the respondent continue"
                onChange={(e) => patch({
                  validation: q.validation.map((x, j) => (j === i
                    ? { ...x, severity: e.target.value === "warning" ? "warning" as const : undefined }
                    : x)),
                })}>
                <option value="error">blocks</option>
                <option value="warning">warns</option>
              </select>
              {q.validation.length > 1 && (
                <span className="ld-rule-move">
                  <button className="btn small" title="Move this rule up" disabled={i === 0} data-testid="validation-rule-up"
                    onClick={() => { const n = [...q.validation]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; patch({ validation: n }); }}>↑</button>
                  <button className="btn small" title="Move this rule down" disabled={i === q.validation.length - 1} data-testid="validation-rule-down"
                    onClick={() => { const n = [...q.validation]; [n[i], n[i + 1]] = [n[i + 1], n[i]]; patch({ validation: n }); }}>↓</button>
                </span>
              )}
              <button className="btn small danger" data-testid="validation-rule-remove"
                onClick={() => patch({ validation: q.validation.filter((_, j) => j !== i) })}>×</button>
            </div>
            {/*
              * The message gets its own full-width row rather than a slot in
              * `opt-row` beside the kind/value/severity controls — that row
              * is exactly as tall as its shortest sibling wants to be, which
              * is precisely the box the September review called "far too
              * small". A rich, growing message belongs on a line no other
              * control constrains the height of.
              */}
            {/*
              * (before the message, so the condition editor below stays the
              * card's last block)
              *
              * CONDITIONAL VALIDATION — the rule is checked only while `when`
              * holds ("Q5 must be ≥ 18 only when Q4 = adult"). The engine has
              * always honoured `when`; it had no control here, so it could be
              * set only by the Copilot or an import, and never seen again.
              */}
            <div style={{ marginTop: 6 }} data-testid="validation-when">
              <OptionalCondition label="Check this rule only when" value={v.when}
                hint="Otherwise the rule is checked for every respondent."
                workspace={inWorkspace ? false : { title: `Validation — rule ${i + 1} applies when`, subject: subjectOf(q), description: "Check this rule only when the following condition is met:" }}
                onChange={(when) => patch({
                  validation: q.validation.map((x, j) => (j === i ? { ...x, when } : x)),
                })} />
            </div>
            <ValidationMessageField
              value={v.message}
              format={v.messageFormat}
              questionId={q.id}
              onChange={(next) => patch({
                validation: q.validation.map((x, j) => (j === i ? { ...x, ...next } : x)),
              })}
            />
            {pipingIssues.map((p, pi) => (
              <div key={pi} className="chip warn" data-testid="validation-message-piping-warning" style={{ marginTop: 4 }}>
                {p}
              </div>
            ))}
            {/*
              * What the respondent gets, in the runtime's own error styling
              * and through the runtime's own sanitiser — so a tag the
              * sanitiser strips is visibly absent HERE rather than in field.
              */}
            {v.message && (
              <div className="vm-preview" data-testid="validation-message-preview">
                <span className="vm-preview-label">Respondent sees</span>
                {v.messageFormat === "html"
                  ? <div className="rs-error-msg rs-error-rich"
                      dangerouslySetInnerHTML={{ __html: messagePreviewHtml(v.message) }} />
                  : <div className="rs-error-msg">{v.message}</div>}
              </div>
            )}
            {v.kind === "condition" && (
              /*
                * The Universal Logic Engine's own builder — nested AND/OR/
                * NOT, COUNT, cross-question, matrix-cell (row/column
                * pickers), and loop sources — reused verbatim, not forked.
                * Its own Visual⇄Expression tab bar IS the "mode" the brief
                * asks for; "Simple" mode is just picking one of the flat
                * kinds above instead of this one.
                */
              <div style={{ marginTop: 6 }} data-testid="validation-condition-editor">
                {/* the engine fails the answer when this holds — say so, it is the opposite of a "Show when" */}
                <div className="flabel">The answer is INVALID when</div>
                <ConditionEditor
                  value={v.check ?? newConditionGroup()}
                  layout={inWorkspace ? "wide" : "narrow"}
                  workspace={inWorkspace ? false : { title: `Validation — rule ${i + 1}`, subject: subjectOf(q), description: `The answer to ${q.code} is INVALID when the following condition is met:` }}
                  onChange={(check) => patch({
                    validation: q.validation.map((x, j) => (j === i ? { ...x, check } : x)),
                  })}
                />
              </div>
            )}
          </div>
        );
      })}
      {textual ? (
        /* Validation Rules → Add Logic → Select Validation Type (Excel item 3) */
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }} data-testid="validation-add-logic">
          <span className="muted" style={{ fontSize: 12.5 }}>Add logic:</span>
          {([["min_length", "Minimum length", 1], ["max_length", "Maximum length", 255], ["length_range", "Character range", { min: 1, max: 255 }], ["email", "Content type", undefined], ["pattern", "Custom", ""]] as const).map(([kind, label, value]) => (
            <button key={kind} type="button" className="btn small" data-testid={`validation-add-${kind}`}
              onClick={() => patch({ validation: [...q.validation, { kind: kind as ValidationRule["kind"], ...(value !== undefined ? { value } : {}) } as ValidationRule] })}>+ {label}</button>
          ))}
        </div>
      ) : (
        <button className="btn small" data-testid="validation-rule-add"
          onClick={() => patch({ validation: [...q.validation, { kind: "required" }] })}>+ rule</button>
      )}
    </div>
  );
}

/**
 * CARRY FORWARD, with only the choices that mean something for the source.
 *
 * The list offered "selected / NOT selected / displayed / answered rows / all"
 * whatever the source was, so a single-select showed "answered rows" (which
 * reads the same as "selected" there) and a grid showed "selected options"
 * (a grid has rows, not options) — five near-duplicates nobody could tell
 * apart (Oweas 1, 2, 3, 6). Each choice now names what it carries for THIS
 * source and says so underneath. A grid source can also narrow to the rows
 * where chosen columns were picked (29-09 #6), and every source can take a
 * per-item condition (`where`), which existed in the engine with no control.
 */
function CarryForwardEditor({ q, patch }: { q: Question; patch(p: Partial<Question>): void }) {
  const s = useStudio();
  const cf = q.carryForward!;
  const src = s.def.questions.find((x) => x.id === cf.sourceQuestionId);
  const axes = gridAxes(src);
  const grid = !!src && axes.isGrid && src.rows.length > 0;
  const item = grid ? "rows" : "options";
  const multi = !!src && (src.type === "multi_select" || src.type === "multi_dropdown" || src.type === "image_select" || src.type === "ranking");
  type F = NonNullable<typeof cf.filter>;
  const choices: { value: F; label: string; hint: string }[] = grid
    ? [
        { value: "answered_rows", label: "answered rows", hint: `The rows of ${src!.code} the respondent gave an answer for.` },
        { value: "not_selected", label: "unanswered rows", hint: `The rows of ${src!.code} that were shown and left unanswered.` },
        { value: "displayed", label: "displayed rows", hint: `Every row ${src!.code} actually showed this respondent (after its own masking and logic).` },
        { value: "all", label: "all rows", hint: `Every row ${src!.code} defines, shown or not.` },
      ]
    : [
        { value: "selected", label: multi ? "selected options" : "the selected option", hint: `What the respondent picked in ${src?.code ?? "the source"}.` },
        { value: "not_selected", label: "NOT selected options", hint: `What ${src?.code ?? "the source"} showed and the respondent did not pick.` },
        { value: "displayed", label: "displayed options", hint: `Every option ${src?.code ?? "the source"} actually showed this respondent.` },
        { value: "all", label: "all options", hint: `Every option ${src?.code ?? "the source"} defines, shown or not.` },
      ];
  /* a stored value the source does not offer stays selectable — and visible — rather than silently changing */
  const current = (cf.filter ?? "selected") as F;
  /* "displayed" IS "all" unless the source can change its own list — then it is not offered (Oweas #6) */
  if (src && !displayedListCanVary(s.def, src, grid ? "rows" : "options") && current !== "displayed") {
    const at = choices.findIndex((c) => c.value === "displayed");
    if (at >= 0) choices.splice(at, 1);
  }
  const effective: F = grid && current === "selected" ? "answered_rows" : !grid && current === "answered_rows" ? "selected" : current;
  const hint = choices.find((c) => c.value === effective)?.hint;
  const set = (p: Partial<typeof cf>) => patch({ carryForward: { ...cf, ...p } });
  const colChoices = grid ? axes.columns : [];
  const cols = (cf.columns ?? []).map(String);
  /* B47–B55: destinations by the TARGET's type; the stored value is read through the normaliser, never rewritten on render */
  const destinations = carryForwardDestinations(q);
  const into = normalizeCarryForwardInto(q, cf.into);
  const stale = destinations.length > 0 && !destinations.some((d) => d.value === cf.into);
  /*
   * SOURCES THAT HAVE SOMETHING TO CARRY. An open end or a number has no list,
   * so offering it as a source was an impossible choice; a question whose list
   * is itself carried or built at runtime still qualifies. The stored source is
   * always listed, so an old choice stays visible rather than silently moving.
   */
  const sources = s.def.questions.filter((x) => x.id !== q.id && (
    x.id === cf.sourceQuestionId || shapeHasAxis(x, "options") || shapeHasAxis(x, "rows") || !!x.carryForward || (x.optionPipeline?.length ?? 0) > 0
  ));

  return (
    <div className="card" style={{ padding: 10 }} data-testid="carry-forward-editor">
      <div className="row" style={{ flexWrap: "wrap" }}>
        <select className="select" value={cf.sourceQuestionId} data-testid="cf-source"
          onChange={(e) => set({ sourceQuestionId: e.target.value, columns: undefined })}>
          {sources.map((x) => (
            <option key={x.id} value={x.id}>{x.code}</option>
          ))}
        </select>
        <select className="select" value={effective} data-testid="cf-filter"
          onChange={(e) => set({ filter: e.target.value as F })}>
          {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        {/*
          * THE DESTINATION FOLLOWS THE TARGET'S TYPE (client review 23/10/2026,
          * B47–B55). A choice question has one place for carried items — its
          * answer list, which researchers call the rows — so it is shown, not
          * chosen. A grid offers rows and columns. "Options" is not a visible
          * choice anywhere; the stored value stays `options | rows | columns`
          * and an old or impossible value is normalised (`normalizeCarryForwardInto`).
          */}
        {destinations.length <= 1 ? (
          <span className="chip" data-testid="cf-into" data-into={into} title={destinations[0]?.hint ?? "This question type has no list to carry items into."}>
            {destinations[0]?.label ?? "→ nowhere to carry into"}
          </span>
        ) : (
          <select className="select" value={stale ? cf.into : into} data-testid="cf-into" data-into={stale ? cf.into : into}
            onChange={(e) => set({ into: normalizeCarryForwardInto(q, e.target.value) })}>
            {/* a saved value this type no longer offers stays visible — and selected — until the programmer picks a real destination */}
            {stale && <option value={cf.into} disabled>→ into {cf.into} (no longer offered)</option>}
            {destinations.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        )}
        <label className="row" style={{ gap: 4, fontSize: 13 }} title={`Also keep ${q.code}'s own items (${(destinations.find((d) => d.value === into)?.label ?? into).replace(/^→ into /, "")}), after the carried ones`}>
          <input type="checkbox" checked={cf.keepOwn}
            onChange={(e) => set({ keepOwn: e.target.checked })} />
          keep own
        </label>
        <button className="btn small danger" onClick={() => patch({ carryForward: undefined })}>remove</button>
      </div>
      {hint && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }} data-testid="cf-hint">{hint}</div>}
      {destinations.length > 1 && <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }} data-testid="cf-into-hint">{destinations.find((d) => d.value === into)?.hint}</div>}
      {stale && (
        /* a saved destination this type no longer offers (an older survey, or a type change): nothing is rewritten until the programmer says so */
        <div className="chip warn" style={{ marginTop: 6, display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-testid="cf-into-stale">
          {cf.into === "columns"
            ? "Saved as “into columns”, which is never applied at question level — the carried items currently land nowhere."
            : <>Saved as “into {cf.into}”, which is not offered for this question type.</>}
          {destinations.length > 0 && (
            <button className="btn small" data-testid="cf-into-fix" onClick={() => set({ into })}>
              use {destinations.find((d) => d.value === into)?.label.replace(/^→ /, "") ?? into}
            </button>
          )}
        </div>
      )}
      {grid && colChoices.length > 0 && (
        <div style={{ marginTop: 8 }} data-testid="cf-columns">
          <span className="flabel">Only rows where this {axes.columnLabel.replace(/ \(.*\)$/, "")} was chosen (any of)</span>
          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
            {colChoices.map((c) => (
              <label key={c.ref} className="row" style={{ gap: 4, fontSize: 13 }}>
                <input type="checkbox" data-testid={`cf-col-${c.ref}`} checked={cols.includes(String(c.ref))}
                  onChange={(e) => {
                    const next = e.target.checked ? [...cols, String(c.ref)] : cols.filter((x) => x !== String(c.ref));
                    const typed = next.map((x) => axes.columnMeaning === "option_code"
                      ? (src!.options.find((o) => String(o.code) === x)?.code ?? x)
                      : x);
                    set({ columns: typed.length ? typed : undefined });
                  }} />
                {c.label || c.ref}
              </label>
            ))}
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>None ticked: every row the setting above carries.</div>
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <OptionalCondition perOption label="Only carry items where" value={cf.where}
          hint="A condition on each carried item — @option.code, @option.label — or on other answers."
          workspace={{ title: "Carry-forward — only carry items where", subject: subjectOf(q), description: `Carry an item from ${src?.code ?? "the source"} into ${q.code} only when the following condition is met (“this option” is the item being carried):` }}
          onChange={(where) => set({ where })} />
      </div>
    </div>
  );
}

/** "Q5 — Which brand do you use?" for a dialog title */
export function subjectOf(q: Question): string {
  const text = stripHtmlText(q.text ?? "").trim();
  return text ? `${q.code}: ${text.length > 70 ? `${text.slice(0, 70)}…` : text}` : q.code;
}

/** every page in the flow, wherever it is nested — the targets a skip rule can name */
function flowPages(flow: unknown[]): { id: string; title?: string }[] {
  const pages: { id: string; title?: string }[] = [];
  const walk = (nodes: any[]) => {
    for (const n of nodes) {
      if (n.type === "page") pages.push(n);
      if (n.children) walk(n.children);
      if (n.branches) for (const b of n.branches) walk(b.children);
      if (n.otherwise) walk(n.otherwise);
    }
  };
  walk(flow as any[]);
  return pages;
}

/** the THEN half of a skip rule, in words */
function skipTargetText(rule: SkipRule, def: { questions: Question[]; flow: unknown[] }): string {
  const t = rule.target;
  if (t.kind === "question") return `go to ${def.questions.find((x) => x.id === t.ref)?.code ?? "(pick a question)"}`;
  if (t.kind === "page") return `go to page ${flowPages(def.flow).find((p) => p.id === t.ref)?.title ?? t.ref ?? "(pick a page)"}`;
  if (t.kind === "url") return `go to ${t.ref || "(URL)"}`;
  if (t.kind === "terminate") return `terminate (${t.status ?? "terminated"})`;
  return "end the survey (complete)";
}

/** a skip rule the engine could not follow — what blocks Save in the workspace */
function skipRulesProblem(rules: SkipRule[]): string | null {
  for (let i = 0; i < rules.length; i++) {
    const t = rules[i].target;
    if ((t.kind === "question" || t.kind === "page") && !t.ref) return `Rule ${i + 1}: pick where to go`;
    if (t.kind === "url" && !/^https?:\/\//i.test(t.ref ?? "")) return `Rule ${i + 1}: the URL must start with http:// or https://`;
  }
  return null;
}

/**
 * The skip rules — inline in the Properties panel and, through the workspace
 * button, in the centred dialog with the whole list (add / remove / reorder,
 * every condition in the wide builder). One component for both, over a plain
 * `rules` + `onChange` pair, so the dialog's draft is just another caller.
 */
function SkipRulesList({ q, rules, onChange, inWorkspace }: {
  q: Question; rules: SkipRule[]; onChange(rules: SkipRule[]): void; inWorkspace?: boolean;
}) {
  const s = useStudio();
  const pages = flowPages(s.def.flow as unknown[]);
  const setRule = (i: number, r: SkipRule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rules.length) return;
    const next = [...rules];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div data-testid={inWorkspace ? "skip-rules-workspace" : "skip-rules"}>
      {rules.map((rule, i) => (
        <div key={rule.id} className="card" style={{ padding: 10 }} data-testid="skip-rule">
          <div className="row ld-rule-head" style={{ marginBottom: 4 }}>
            <span className="flabel" style={{ margin: 0 }}>RULE {i + 1}</span>
            <span className="grow" />
            {rules.length > 1 && (
              <span className="ld-rule-move">
                <button className="btn small" title="Move this rule up" disabled={i === 0} data-testid="skip-rule-up" onClick={() => move(i, -1)}>↑</button>
                <button className="btn small" title="Move this rule down" disabled={i === rules.length - 1} data-testid="skip-rule-down" onClick={() => move(i, 1)}>↓</button>
              </span>
            )}
            <button className="btn small danger" title="Remove this skip rule" data-testid="skip-rule-remove"
              onClick={() => onChange(rules.filter((_, j) => j !== i))}>×</button>
          </div>
          <div className="logic-if">IF</div>
          <ConditionEditor value={rule.when} onChange={(when) => setRule(i, { ...rule, when })}
            layout={inWorkspace ? "wide" : "narrow"}
            workspace={inWorkspace ? false : { title: `Skip logic — rule ${i + 1}`, subject: subjectOf(q), description: `After ${q.code} is answered, skip ahead when the following condition is met:` }} />
          {isEmptyConditionTree(rule.when) && (
            /* an empty condition holds, so an unfinished rule skips EVERY
             * respondent — "+ skip rule" starts here with "end" as the target */
            <div className="chip warn" data-testid={`skip-always-${i}`} style={{ marginTop: 6 }}>
              No condition yet — this rule skips every respondent. Add a condition, or remove the rule.
            </div>
          )}
          <div className="row skip-target" style={{ marginTop: 8 }}>
            <span className="flabel logic-then-word" style={{ marginBottom: 0 }}>THEN GO TO</span>
            <select className="select" value={rule.target.kind}
              onChange={(e) => setRule(i, { ...rule, target: { ...rule.target, kind: e.target.value as any } })}>
              <option value="question">question</option>
              <option value="page">page</option>
              <option value="end">end (complete)</option>
              <option value="terminate">terminate</option>
              <option value="url">external URL</option>
            </select>
            {rule.target.kind === "question" && (
              <select className="select grow" value={rule.target.ref ?? ""}
                onChange={(e) => setRule(i, { ...rule, target: { ...rule.target, ref: e.target.value } })}>
                <option value="">— pick —</option>
                {s.def.questions.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
              </select>
            )}
            {rule.target.kind === "page" && (
              <select className="select grow" value={rule.target.ref ?? ""}
                onChange={(e) => setRule(i, { ...rule, target: { ...rule.target, ref: e.target.value } })}>
                <option value="">— pick —</option>
                {pages.map((p) => <option key={p.id} value={p.id}>{p.title ?? p.id}</option>)}
              </select>
            )}
            {rule.target.kind === "url" && (
              <input className="input skip-url" placeholder="https://example.com/thanks"
                value={rule.target.ref ?? ""}
                onChange={(e) => setRule(i, { ...rule, target: { ...rule.target, ref: e.target.value } })} />
            )}
            {rule.target.kind === "terminate" && (
              <select className="select" value={rule.target.status ?? "terminated"}
                onChange={(e) => setRule(i, { ...rule, target: { ...rule.target, status: e.target.value as any } })}>
                <option value="terminated">terminated</option>
                <option value="screened">screened</option>
                <option value="quota_full">quota full</option>
              </select>
            )}
          </div>
        </div>
      ))}
      <button className="btn small" data-testid="skip-rule-add" onClick={() =>
        onChange([...rules, {
          id: uid("skip"),
          when: { type: "group", op: "and", children: [] },
          target: { kind: "end" },
        }])}>
        + skip rule
      </button>
    </div>
  );
}

function SkipLogicEditor({ q, patch }: { q: Question; patch(p: Partial<Question>): void }) {
  const s = useStudio();
  const [open, setOpen] = React.useState(false);
  const compact = useCompactLogic();
  const rules = q.skipLogic ?? [];
  return (
    <div>
      {/* the whole list in one wide view: the 23-Oct review's centred logic workspace */}
      <WorkspaceSummary count={rules.length} onOpen={() => setOpen(true)} testId="skip-logic-strip"
        openLabel={rules.length ? "Edit logic" : "Add logic"}>
        {rules.map((r, i) => (
          <span key={r.id} className="ld-rule-strip" data-testid="skip-rule-sentence">
            <span className="ld-rule-n">{i + 1}.</span>
            <span>IF {conditionSummary(s.def, r.when) || "(no condition — every respondent)"} → {skipTargetText(r, s.def)}</span>
          </span>
        ))}
      </WorkspaceSummary>
      {!compact && (
        <div style={{ marginTop: 8 }}>
          <SkipRulesList q={q} rules={rules} onChange={(skipLogic) => patch({ skipLogic })} />
        </div>
      )}
      {open && (
        <LogicDialog<SkipRule[]>
          title="Skip logic" subject={subjectOf(q)}
          description={`After ${q.code} is answered, the first rule whose condition is met decides where the respondent goes next. Rules are checked top to bottom.`}
          value={rules} validate={skipRulesProblem}
          onSave={(skipLogic) => { s.labelNextEdit?.("edit skip logic"); patch({ skipLogic }); }}
          onClose={() => setOpen(false)}>
          {(draft, setDraft) => <SkipRulesList q={q} rules={draft} onChange={setDraft} inWorkspace />}
        </LogicDialog>
      )}
    </div>
  );
}

/**
 * Reusable list-operation builder (reqs §9–11).
 *
 * The operations run in the order shown, so the panel doubles as the
 * documentation of what this question's option list actually does.
 */
function ListOperationsEditor({ q, patch }: { q: Question; patch(p: Partial<Question>): void }) {
  const s = useStudio();
  const ops = q.optionPipeline ?? [];
  const others = s.def.questions.filter((x) => x.id !== q.id);

  const setOp = (i: number, p: Partial<ListOperation>) =>
    patch({ optionPipeline: ops.map((o, j) => (j === i ? { ...o, ...p } : o)) });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= ops.length) return;
    const next = [...ops];
    [next[i], next[j]] = [next[j], next[i]];
    patch({ optionPipeline: next });
  };
  const setSource = (i: number, k: number, p: Partial<ListSource>) =>
    setOp(i, { sources: ops[i].sources.map((x, m) => (m === k ? { ...x, ...p } : x)) });

  return (
    <div data-testid="list-operations">
      <p className="muted" style={{ fontSize: 12.5, marginTop: -2 }}>
        Set operations across any number of earlier questions — intersection, union, difference,
        remaining, dedupe, filter, sort, randomize. They run top to bottom, after the list rules
        above and before the question&apos;s own sorting and randomization.
      </p>
      {ops.map((op, i) => (
        <div key={op.id} className="card" style={{ padding: 10 }}>
          <div className="row" style={{ flexWrap: "wrap", marginBottom: 6 }}>
            <span className="step-badge">{i + 1}</span>
            <select className="select" style={{ width: 210 }} value={op.kind}
              data-testid={`list-op-kind-${i}`}
              onChange={(e) => setOp(i, { kind: e.target.value as any })}>
              {(Object.keys(LIST_OP_LABELS) as (keyof typeof LIST_OP_LABELS)[]).map((k) => (
                <option key={k} value={k}>{LIST_OP_LABELS[k]}</option>
              ))}
            </select>
            {op.kind === "sort" && (
              <select className="select" value={op.order ?? "az"}
                onChange={(e) => setOp(i, { order: e.target.value as any })}>
                <option value="az">A → Z</option><option value="za">Z → A</option>
                <option value="numeric_asc">numeric ↑</option><option value="numeric_desc">numeric ↓</option>
                <option value="original">programmed order</option>
              </select>
            )}
            {op.kind === "randomize" && (
              <>
                <select className="select" value={op.method ?? "shuffle"}
                  onChange={(e) => setOp(i, { method: e.target.value as any })}>
                  <option value="shuffle">shuffle</option><option value="rotate">rotate</option>
                  <option value="reverse_half">reverse half</option><option value="none">keep order</option>
                </select>
                <label className="row" style={{ gap: 4, fontSize: 13 }}>
                  show
                  <CountInput min={1} width={60} value={op.pick}
                    onChange={(v) => setOp(i, { pick: v })} />
                </label>
              </>
            )}
            {op.kind === "carry_forward" && (
              <label className="row" style={{ gap: 4, fontSize: 13 }}>
                <input type="checkbox" checked={op.keepOwn}
                  onChange={(e) => setOp(i, { keepOwn: e.target.checked })} /> keep own options
              </label>
            )}
            <span className="grow" />
            <button className="btn small" onClick={() => move(i, -1)}>↑</button>
            <button className="btn small" onClick={() => move(i, 1)}>↓</button>
            <button className="btn small danger"
              onClick={() => patch({ optionPipeline: ops.filter((_, j) => j !== i) })}>×</button>
          </div>

          {LIST_OPS_WITH_SOURCES.includes(op.kind) && (
            <>
              {op.sources.map((src, k) => (
                <div key={k} className="row" style={{ marginBottom: 4 }}>
                  <select className="select" style={{ width: 150 }} value={src.which}
                    onChange={(e) => setSource(i, k, { which: e.target.value as any })}>
                    <option value="selected">selected in</option>
                    <option value="not_selected">NOT selected in</option>
                    <option value="displayed">displayed in</option>
                    <option value="answered_rows">answered rows of</option>
                    <option value="all">all options of</option>
                  </select>
                  <select className="select grow" value={src.questionId}
                    onChange={(e) => setSource(i, k, { questionId: e.target.value })}>
                    {others.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
                  </select>
                  <button className="btn small danger"
                    onClick={() => setOp(i, { sources: op.sources.filter((_, m) => m !== k) })}>×</button>
                </div>
              ))}
              <button className="btn small" disabled={others.length === 0}
                onClick={() => setOp(i, { sources: [...op.sources, { questionId: others[0].id, which: "selected" }] })}>
                + list
              </button>
            </>
          )}

          {op.kind === "filter" && (
            <div style={{ marginTop: 6 }}>
              <div className="flabel">KEEP OPTIONS WHERE</div>
              <ConditionEditor perOption
                value={op.where ?? { type: "group", op: "and", children: [] }}
                workspace={{ title: `List operation ${i + 1} — keep options where`, subject: subjectOf(q), description: "Keep an option only when the following condition is met (“this option” is the option being tested):" }}
                onChange={(where) => setOp(i, { where })} />
            </div>
          )}

          <div style={{ marginTop: 6 }}>
            <OptionalCondition label="Only run this step when" value={op.when}
              workspace={{ title: `List operation ${i + 1} — run only when`, subject: subjectOf(q) }}
              onChange={(when) => setOp(i, { when })} />
          </div>
          <div className="logic-summary">{listOperationSummary(s.def, op)}</div>
        </div>
      ))}
      <button className="btn small" data-testid="add-list-op"
        onClick={() => patch({
          optionPipeline: [...ops, {
            id: uid("lop"),
            kind: "intersect",
            sources: others.length ? [{ questionId: others[0].id, which: "selected" }] : [],
            keepOwn: false,
          } as ListOperation],
        })}>
        + list operation
      </button>
    </div>
  );
}

/* ---------------------------------------------------------- list logic */

type ListLogicRule = NonNullable<Question["listLogic"]>[number];

const LIST_ACTION_TEXT: Record<string, string> = { include: "include only", exclude: "exclude", prioritize: "move to top", deprioritize: "move to bottom" };
const LIST_WHICH_TEXT: Record<string, string> = { selected: "items selected in", not_selected: "items NOT selected in", displayed: "items displayed in" };

/** the list rules over a plain `rules` + `onChange` pair — inline and in the workspace */
function ListLogicRules({ q, rules, onChange, inWorkspace }: {
  q: Question; rules: ListLogicRule[]; onChange(rules: ListLogicRule[]): void; inWorkspace?: boolean;
}) {
  const s = useStudio();
  const set = (ri: number, p: Partial<ListLogicRule>) => onChange(rules.map((x, j) => (j === ri ? { ...x, ...p } : x)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rules.length) return;
    const next = [...rules];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div data-testid={inWorkspace ? "list-logic-workspace" : "list-logic-rules"}>
      {rules.map((rule, ri) => (
        <div key={rule.id} className="card" style={{ padding: 10 }} data-testid="list-logic-rule">
          <div className="row" style={{ flexWrap: "wrap" }}>
            {inWorkspace && <span className="flabel" style={{ margin: 0 }}>RULE {ri + 1}</span>}
            <select className="select" style={{ width: 120 }} value={rule.action} data-testid="list-logic-action"
              onChange={(e) => set(ri, { action: e.target.value as any })}>
              <option value="include">include only</option>
              <option value="exclude">exclude</option>
              <option value="prioritize">move to top</option>
              <option value="deprioritize">move to bottom</option>
            </select>
            <select className="select" style={{ width: 140 }} value={rule.which} data-testid="list-logic-which"
              onChange={(e) => set(ri, { which: e.target.value as any })}>
              <option value="selected">items selected in</option>
              <option value="not_selected">items NOT selected in</option>
              <option value="displayed">items displayed in</option>
            </select>
            <select className="select grow" value={rule.sourceQuestionId} data-testid="list-logic-source"
              onChange={(e) => set(ri, { sourceQuestionId: e.target.value })}>
              {s.def.questions.filter((x) => x.id !== q.id).map((x) => (
                <option key={x.id} value={x.id}>{x.code}</option>
              ))}
            </select>
            {rules.length > 1 && (
              <span className="ld-rule-move">
                <button className="btn small" title="Move this rule up" disabled={ri === 0} onClick={() => move(ri, -1)}>↑</button>
                <button className="btn small" title="Move this rule down" disabled={ri === rules.length - 1} onClick={() => move(ri, 1)}>↓</button>
              </span>
            )}
            <button className="btn small danger" data-testid="list-logic-remove" onClick={() => onChange(rules.filter((_, j) => j !== ri))}>×</button>
          </div>
          {/* the engine has always gated a list rule on `when`; it had no control here */}
          <div style={{ marginTop: 6 }}>
            <OptionalCondition label="Apply this rule only when" value={rule.when}
              hint="Otherwise it applies to every respondent."
              workspace={inWorkspace ? false : { title: `List logic — rule ${ri + 1} applies when`, subject: subjectOf(q), description: "Apply this list rule only when the following condition is met:" }}
              onChange={(when) => set(ri, { when })} />
          </div>
        </div>
      ))}
      <button className="btn small" disabled={s.def.questions.length < 2} data-testid="list-logic-add"
        onClick={() => onChange([...rules, {
          id: uid("ll"),
          sourceQuestionId: s.def.questions.find((x) => x.id !== q.id)!.id,
          action: "include", which: "selected",
        } as ListLogicRule])}>
        + list rule
      </button>
    </div>
  );
}

function ListLogicEditor({ q, patch }: { q: Question; patch(p: Partial<Question>): void }) {
  const s = useStudio();
  const [open, setOpen] = React.useState(false);
  const compact = useCompactLogic();
  const rules = q.listLogic ?? [];
  return (
    <div data-testid="list-logic">
      <WorkspaceSummary count={rules.length} onOpen={() => setOpen(true)} testId="list-logic-strip"
        openLabel={rules.length ? "Edit logic" : "Add logic"}>
        {rules.map((r, i) => (
          <span key={r.id} className="ld-rule-strip" data-testid="list-logic-sentence">
            <span className="ld-rule-n">{i + 1}.</span>
            <span>{LIST_ACTION_TEXT[r.action] ?? r.action} {LIST_WHICH_TEXT[r.which] ?? r.which} {s.def.questions.find((x) => x.id === r.sourceQuestionId)?.code ?? "?"}{r.when ? ` — only when ${conditionSummary(s.def, r.when)}` : ""}</span>
          </span>
        ))}
      </WorkspaceSummary>
      {!compact && (
        <div style={{ marginTop: 8 }}>
          <ListLogicRules q={q} rules={rules} onChange={(listLogic) => patch({ listLogic })} />
        </div>
      )}
      {open && (
        <LogicDialog<ListLogicRule[]>
          title="Keep, remove or reorder by an earlier answer (list logic)" subject={subjectOf(q)}
          description={`Decide which of ${q.code}'s own options stay, go or come first, from what an earlier question selected or showed. Rules apply top to bottom, before sorting and randomization.`}
          value={rules}
          onSave={(listLogic) => { s.labelNextEdit?.("edit list logic"); patch({ listLogic }); }}
          onClose={() => setOpen(false)}>
          {(draft, setDraft) => <ListLogicRules q={q} rules={draft} onChange={setDraft} inWorkspace />}
        </LogicDialog>
      )}
    </div>
  );
}

/**
 * Survey-level settings: title, code, URL slugs and access mode.
 *
 * These used to live inside the Properties panel's "no question selected"
 * branch, so the moment a programmer clicked any question the Access mode
 * control vanished with no way back — which is why "the study mode doesn't
 * save" was the most common report. It has its own Settings tab now, always
 * reachable, and the same component is reused in the empty Properties state.
 */
/* ------------------------------------------------------------ Survey Settings, in sections (2026-11-10) */
type SettingsSectionId = "identity" | "access" | "quality" | "scoring" | "research";
const SETTINGS_SECTIONS: { id: SettingsSectionId; title: string; desc: string }[] = [
  { id: "identity", title: "Survey and link", desc: "The survey's title and code, and the address respondents open." },
  { id: "access", title: "Who can take this survey", desc: "How respondents get in, whether they can take it again, and dictation for open-text answers." },
  { id: "quality", title: "Response quality", desc: "The checks every finished response is scored with: strictness, rules, your own rules, telemetry and privacy." },
  { id: "scoring", title: "Assessment and rewards", desc: "Marking the survey as a test or quiz, and points, badges and levels for respondents." },
  { id: "research", title: "Research design", desc: "The objective, hypotheses, population and constructs the analysis framework, the findings and the report are built on. The copilot writes here too; what you type is what it reads." },
];
/** which sections were folded — kept while the page is open, so leaving Survey Settings and coming back does not reopen them */
let rememberedSections: Record<SettingsSectionId, boolean> | null = null;

function SettingsSection({ id, anchor, open, onToggle, children }: { id: SettingsSectionId; anchor?: string; open: boolean; onToggle(id: SettingsSectionId): void; children: React.ReactNode }) {
  const meta = SETTINGS_SECTIONS.find((x) => x.id === id)!;
  return (
    <section className={`ss-sec${open ? " open" : ""}`} id={`ss-${id}`} data-testid={`ss-sec-${id}`} data-open={open ? "1" : "0"}>
      {anchor && <span id={anchor} className="ss-anchor" />}
      <button type="button" className="ss-head" aria-expanded={open} aria-controls={`ss-body-${id}`} onClick={() => onToggle(id)} data-testid={`ss-head-${id}`}>
        <span className="ss-caret" aria-hidden>{open ? "▾" : "▸"}</span>
        <span className="ss-title"><strong>{meta.title}</strong><span className="ss-desc">{meta.desc}</span></span>
      </button>
      {/* folded, not unmounted: what was typed stays, and a folded section's fields can still be read */}
      <div className="ss-body" id={`ss-body-${id}`} hidden={!open}>{children}</div>
    </section>
  );
}

export function SurveySettings() {
  const s = useStudio();
  const dep = s.def.deployment;
  const mode = dep.access.mode;
  const [open, setOpen] = React.useState<Record<SettingsSectionId, boolean>>(() => rememberedSections ?? { identity: true, access: true, quality: true, scoring: true, research: true });
  const remember = (next: Record<SettingsSectionId, boolean>) => { rememberedSections = next; return next; };
  const toggle = (id: SettingsSectionId) => setOpen((o) => remember({ ...o, [id]: !o[id] }));

  return (
    <div data-testid="survey-settings" className="ss">
      {/* 2026-11-10: the page in five named sections — what each is for, a way to jump to it, and each can be folded away.
          It used to be one unbroken run from the title to the research design. */}
      <nav className="ss-nav" aria-label="Survey settings sections" data-testid="ss-nav">
        {SETTINGS_SECTIONS.map((x) => <button key={x.id} type="button" className="btn tiny" onClick={() => { setOpen((o) => remember({ ...o, [x.id]: true })); requestAnimationFrame(() => document.getElementById(`ss-${x.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" })); }}>{x.title}</button>)}
      </nav>
      <SettingsSection id="identity" open={open.identity} onToggle={toggle}>
      {/*
        * Sept 21 follow-up: these used to be single fields stacked full
        * width in a 620px column. `.settings-grid` (design-system.css)
        * reflows them into 2+ columns on a wide window instead of forcing
        * one field to stretch edge to edge — every input, onChange and
        * data-testid below is untouched, only the wrapping layout changed.
        */}
      <div className="settings-grid">
        <label className="f"><span>Title</span>
          <input className="input" value={s.def.meta.title}
            onChange={(e) => s.update((d) => { d.meta.title = e.target.value; })} /></label>
        <label className="f"><span>Survey code</span>
          <input className="input mono" value={s.def.meta.code}
            onChange={(e) => s.update((d) => { d.meta.code = e.target.value; })} /></label>
      </div>

      <h4 className="ss-sub">Survey URL</h4>
      <p className="muted" style={{ fontSize: 12.5, marginTop: -4 }}>
        Must be unique across surveys — respondents get
        <span className="mono"> /s/{dep.clientSlug || "client"}/{dep.studySlug || "study-001"}</span>
      </p>
      <div className="settings-grid">
        <label className="f"><span>Client slug</span>
          <input className="input mono" value={dep.clientSlug}
            placeholder="acme"
            onChange={(e) => s.update((d) => {
              d.deployment.clientSlug = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
            })} /></label>
        <label className="f"><span>Study slug</span>
          <input className="input mono" value={dep.studySlug}
            placeholder="brand-tracker-2026"
            onChange={(e) => s.update((d) => {
              d.deployment.studySlug = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
            })} /></label>
        {/* white labelling stops at CSS unless the domain in the address bar
            changes too; the field existed and nothing read it */}
        <label className="f"><span>Custom domain (optional)</span>
          <input className="input mono" value={dep.customDomain ?? ""} data-testid="custom-domain"
            placeholder="survey.acme.com"
            onChange={(e) => s.update((d) => {
              d.deployment.customDomain = e.target.value.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "") || undefined;
            })} /></label>
      </div>
      {dep.customDomain && (
        <p className="muted" style={{ fontSize: 12.5, marginTop: -4 }}>
          Respondent links will use <span className="mono">https://{dep.customDomain}</span>. Point it
          at the runtime in DNS, with a certificate, before you deploy — the platform builds the link,
          it cannot make the domain resolve.
        </p>
      )}

      </SettingsSection>

      <SettingsSection id="access" open={open.access} onToggle={toggle}>
      <div className="settings-grid">
        <label className="f"><span>Access mode</span>
          <select className="select" data-testid="access-mode" value={mode}
            onChange={(e) => s.update((d) => { d.deployment.access.mode = e.target.value as any; })}>
            <option value="open">Open link — anyone with the URL</option>
            <option value="password">Password protected</option>
            <option value="unique_links">Unique respondent links</option>
            <option value="invitation">Email invitations</option>
          </select></label>

        {mode === "password" && (
          <label className="f"><span>Password</span>
            <input className="input" value={dep.access.password ?? ""}
              placeholder="respondents are asked for this"
              onChange={(e) => s.update((d) => { d.deployment.access.password = e.target.value; })} /></label>
        )}
      </div>

      {/*
        * This used to be a warning that no invitation screen existed, and
        * that the live link would therefore refuse everyone. It now points at
        * the screen (§24). The substance that remains true is worth keeping:
        * a personal-link survey has nobody who can take it until a list has
        * been uploaded, and Test Survey works regardless because it mints a
        * throwaway token.
        */}
      {(mode === "unique_links" || mode === "invitation") && (
        <div className="chip qd-note" style={{ marginBottom: 10 }} data-testid="access-personal-note">
          Each respondent needs their own link. Upload the list under{" "}
          <strong>Distribution</strong>, where each person&apos;s link is minted and can be downloaded for sending.
          Until somebody is on the list the live link has nobody to admit; <strong>Test Survey still works</strong> —
          it mints a throwaway token for you.
        </div>
      )}

      <label className="row" style={{ gap: 6, fontSize: 13, marginBottom: 8 }}>
        <input type="checkbox" checked={dep.access.allowRetake ?? false}
          onChange={(e) => s.update((d) => { d.deployment.access.allowRetake = e.target.checked; })} />
        Allow a respondent to retake the survey
      </label>

      {mode === "open" && (
        <label className="row" style={{ gap: 6, fontSize: 13, marginBottom: 8 }}
          title="Cloudflare Turnstile, once, before the first page of the live open link. It runs only where the survey runtime has TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY; without them this does nothing. Test links and resumed sessions are never challenged. The quality checks' bot rules still run on every finished response.">
          <input type="checkbox" checked={dep.access.botChallenge ?? false} data-testid="access-bot-challenge"
            onChange={(e) => s.update((d) => { if (e.target.checked) d.deployment.access.botChallenge = true; else delete d.deployment.access.botChallenge; })} />
          Ask for a bot check (“I'm not a robot”) before the survey starts
        </label>
      )}

      {/* dictation on every free-text field, on by default; a question can opt itself out in Properties → State */}
      <label className="row" style={{ gap: 6, fontSize: 13, marginBottom: 8 }}
        title="A microphone beside each editable free-text field (text answers, Other boxes, text fields of forms and lists) when the respondent's browser can recognise speech. Recognition runs in the browser — no audio is sent by the survey. Never on numeric, email, phone, URL, date, ZIP or masked fields.">
        <input type="checkbox" checked={dep.speechInput !== false} data-testid="survey-speech-input"
          onChange={(e) => s.update((d) => { if (e.target.checked) delete d.deployment.speechInput; else d.deployment.speechInput = false; })} />
        Let respondents dictate open-text answers (microphone)
      </label>
      {/* #16: where the browser has no recogniser (Firefox) or it fails, record → the runtime's speech-to-text (metered to this project), after the respondent agrees */}
      <label className="row" style={{ gap: 6, fontSize: 13, marginBottom: 8, marginLeft: 22 }}
        title="Firefox has no speech recognition, and a browser's own can fail. With this on, the microphone records the answer instead (after the respondent agrees once) and the runtime's speech-to-text types it into the box — metered per minute to this project. The audio is not kept. Off: dictation only where the browser can do it itself.">
        <input type="checkbox" checked={dep.speechInput !== false && dep.speechServer !== false} disabled={dep.speechInput === false} data-testid="survey-speech-server"
          onChange={(e) => s.update((d) => { if (e.target.checked) delete d.deployment.speechServer; else d.deployment.speechServer = false; })} />
        …and use our transcription service where the browser cannot (Firefox) — metered
      </label>

      </SettingsSection>

      <SettingsSection id="quality" open={open.quality} onToggle={toggle}>
      <QualitySettings />
      </SettingsSection>

      <SettingsSection id="scoring" open={open.scoring} onToggle={toggle}>
      {/* ASSESSMENT (K4 2026-10-25, ported 2026-10-29): one "this survey is a test or quiz" checkbox; marking, pass mark, results policy and report sections only once ticked */}
      <AssessmentSettingsCard />
      {/* S5a (GA-06/07): points, badges, levels */}
      <GamificationSettingsCard />

      </SettingsSection>

      {/* the research design, editable by hand (Research Engine audit, Phase 1) — the Analysis tab reads it */}
      <SettingsSection id="research" anchor="research-design" open={open.research} onToggle={toggle}>
      <ResearchDesignEditor />
      </SettingsSection>

      <p className="muted" style={{ fontSize: 12.5 }}>
        Changes here autosave to your draft. They reach respondents only when you save a version
        and publish it.
      </p>
    </div>
  );
}

/**
 * The panel is a NARROW surface: with the default logic preference its rule
 * builders render as summaries with "Edit logic ⤢", and the editing happens in
 * the centred workspace (LogicDialog.tsx, 23-Oct review item 3).
 */
export function PropertiesPanel() {
  return <CompactLogicScope><PropertiesPanelBody /></CompactLogicScope>;
}

function PropertiesPanelBody() {
  const s = useStudio();
  const q = selectedQuestion(s);
  const canvas = useCanvas();
  /*
   * Every hook before any early return. These two sat below the "no question"
   * and "element selected" returns, so the panel called a different number of
   * hooks depending on the selection — React's "change in the order of Hooks"
   * warning on every select/deselect, and state that could attach to the
   * wrong slot. Surfaced by the multi-modal suite, which asserts a clean console.
   */
  /** What this question carries that its current type cannot read. */
  const stale = React.useMemo(() => (q ? staleFields(q) : []), [q]);
  const [search, setSearch] = React.useState("");

  /*
   * CONTEXTUAL, NOT SEPARATE.
   *
   * This is the same panel it has always been. When the programmer selects an
   * element in the Live View — an option, a row, a column, a cell — it offers
   * that element's properties instead of the question's, because showing every
   * property of every element at once is precisely what makes a matrix hard to
   * program. Selecting the question, or working in Standard view, gives back
   * the full question interface below, unchanged.
   */
  const elementSel = canvas?.selected;
  if (q && canvas?.mode === "live" && elementSel && elementSel.questionId === q.id && elementSel.type !== "question") {
    return <ElementPanel q={q} sel={elementSel} ann={canvas.annotations} onSelect={canvas.select} />;
  }

  if (!q) {
    return (
      <div>
        <h2>Properties</h2>
        <p className="muted">
          Select a question to edit its logic, validation, randomization, carry-forward and custom
          code.
        </p>
        <h2 style={{ marginTop: 24 }}>Survey</h2>
        <SurveySettings />
      </div>
    );
  }

  const patch = (p: Partial<Question>) =>
    s.update((d) => {
      const i = d.questions.findIndex((x) => x.id === q.id);
      if (i >= 0) d.questions[i] = { ...d.questions[i], ...p } as Question;
    });
  /* merged into the settings as they are at the moment of the edit, not as this render saw them */
  const patchSettings = (p: Partial<Question["settings"]>) =>
    s.update((d) => {
      const i = d.questions.findIndex((x) => x.id === q.id);
      if (i < 0) return;
      const next = { ...d.questions[i].settings, ...p } as Record<string, unknown>;
      for (const [k, v] of Object.entries(p)) if (v === undefined) delete next[k];
      d.questions[i] = { ...d.questions[i], settings: next as Question["settings"] };
    });

  const variantDef = resolveVariant(q.variant);
  /*
   * Capabilities come from the TYPE, so a question created from a preset
   * ("Email") is configurable exactly like the type it is a preset of
   * ("Single-Line Text"). Reading the preset's own list would hide settings
   * from it that its parent offers.
   */
  const effectiveCaps = effectiveCapabilities(q.variant);
  const hasCap = (c: string) =>
    effectiveCaps ? (effectiveCaps as readonly string[]).includes(c) : true;
  const pipingProblems = lintPipingTokens(s.def, `${q.text} ${q.instruction ?? ""}`);
  const exprError =
    q.type === "calculated" && q.settings.expression ? validateExpression(q.settings.expression) : null;
  const logicIssues = lintQuestionLogic(s.def, q);
  /*
   * The loops this question sits inside, so its display logic, skip logic and
   * piping picker can offer the loops' reference columns — and only theirs.
   */
  const loopScope = loopsAroundQuestion(s.def, q.id);
  const showSec = (title: string) =>
    !search.trim() || title.toLowerCase().includes(search.trim().toLowerCase());

  return (
    <LoopScopeProvider loops={loopScope}>
    <div>
      <h2>{q.code} properties</h2>
      <input className="input psec-search" data-testid="properties-search"
        placeholder="Search properties…" value={search}
        onChange={(e) => setSearch(e.target.value)} />
      {loopScope.length > 0 && (
        <div className="chip" data-testid="in-loop-chip" style={{ marginBottom: 6 }} title={`Inside loop${loopScope.length > 1 ? "s" : ""}: ${loopScope.map((l) => l.loopVar).join(" › ")}. Answers are stored per iteration; {{loop.…}} pipes the current item.`}>
          in loop “{loopScope[0].loopVar}”{loopScope.length > 1 ? ` (nested in ${loopScope.slice(1).map((l) => l.loopVar).join(", ")})` : ""}
          {loopScope[0].references?.columns.length ? ` · references: ${loopScope[0].references.columns.map((c) => c.name).join(", ")}` : ""}
        </div>
      )}
      {pipingProblems.map((p, i) => <div key={i} className="chip warn" style={{ marginBottom: 6 }}>{p}</div>)}
      {exprError && <div className="chip warn" style={{ marginBottom: 6 }}>expr: {exprError}</div>}
      {/* Only errors are shown here. Warnings ("operator has no value set")
          are true but fire the instant you add a condition, before there is
          anything to type into — which made the panel look broken on first
          use. They stay available in Logic → Logic check. */}
      {logicIssues.some((i) => i.level === "error") && (
        <div data-testid="logic-issues" style={{ marginBottom: 6 }}>
          {logicIssues.filter((i) => i.level === "error").map((i, k) => (
            <div key={k} className="chip warn" style={{ marginBottom: 4 }}>
              ✕ {i.path}{i.optionCode ? ` [${i.optionCode}]` : ""} — {i.message}
            </div>
          ))}
        </div>
      )}
      {logicIssues.length > 0 && !logicIssues.some((i) => i.level === "error") && (
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>
          {logicIssues.length} logic note{logicIssues.length === 1 ? "" : "s"} — see Logic → Logic check
        </div>
      )}

      {/*
       * CONFIGURATION FROM AN EARLIER TYPE, and a way to be rid of it.
       *
       * A type change now migrates the schema, but a survey written before
       * that still carries whatever its questions had before they were
       * retyped — options on an open end, rows on a numeric, a `minSelections`
       * on a single choice. Nothing renders it, so nothing on screen says it
       * is there; the JSON, the export and everything that reads the schema
       * rather than the screen still see it.
       *
       * It is shown rather than removed on sight, and the button says exactly
       * what it will drop before it drops it — the same rule the type-change
       * dialog follows, for the same reason.
       */}
      {stale.length > 0 && (
        <div className="alert" style={{ marginBottom: 8, fontSize: 12.5 }} data-testid="stale-fields">
          <b>{stale.some((c) => c.kind === "transformed") ? "This question's configuration does not fit its type" : "Left over from an earlier question type"}</b>
          <ul className="tc-list" style={{ marginTop: 4 }}>
            {stale.map((c, k) => <li key={k} data-field={c.field}>{c.detail}</li>)}
          </ul>
          <button className="btn small" data-testid="stale-fields-clear" style={{ marginTop: 6 }}
            onClick={() => {
              s.labelNextEdit?.(`clean up ${q.code}`);
              s.update((d) => {
                const i = d.questions.findIndex((x) => x.id === q.id);
                if (i < 0) return;
                d.questions[i] = migrateQuestionType(d.questions[i], {
                  baseType: d.questions[i].type,
                  id: d.questions[i].variant ?? undefined,
                }).q;
              });
              s.toast(stale.some((c) => c.kind === "transformed") ? `${q.code} corrected — ${stale.length} change${stale.length === 1 ? "" : "s"} applied` : `${q.code} cleaned up — ${stale.length} leftover field${stale.length === 1 ? "" : "s"} removed`);
            }}>
            {stale.some((c) => c.kind === "transformed") ? `Apply ${stale.length === 1 ? "this correction" : `these ${stale.length} corrections`}` : `Remove ${stale.length} leftover field${stale.length === 1 ? "" : "s"}`}
          </button>
        </div>
      )}

      {/* Logic reads as IF → THEN: the conditions, then what happens. */}
      {showSec("Display logic") && (
      <CollapsibleSection id="display-logic" title="Display logic" active={!isEmptyConditionTree(q.displayLogic)}>
      <div className="logic-rule">
        <div className="logic-if">IF</div>
        <OptionalCondition label="these conditions hold" purpose={`Display ${q.code} if`}
          hint={`Nothing here means ${q.code} always shows.`}
          workspace={{ title: "Display logic", subject: subjectOf(q), description: `Display ${q.code} only if the following condition is met:` }}
          value={q.displayLogic} onChange={(c) => patch({ displayLogic: c })} />
        <div className="logic-then">
          <span className="logic-then-word">THEN</span> show <strong>{q.code}</strong>
        </div>
      </div>
      </CollapsibleSection>
      )}

      {showSec("Skip logic") && (
      <CollapsibleSection id="skip-logic" title="Skip logic" active={(q.skipLogic?.length ?? 0) > 0}>
      <SkipLogicEditor q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {/* ternary logic over earlier answers: the text shown, the options shown, their labels (2026-11-07) */}
      {q.type !== "html" && showSec("Dynamic text & options (ternary)") && (
      <CollapsibleSection id="dynamic-logic" title="Dynamic text & options (ternary)" active={!!(q.dynamicText || q.dynamicOptions || q.options?.some((o) => o.labelExpression))}>
      <DynamicLogicEditor q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {/* S4b (GA-05): a native timer on any question — one clock per page */}
      {showSec("Timer") && (
      <CollapsibleSection id="timer" title="Timer" active={!!q.timer || !!(q.settings as { stimulusSeconds?: number }).stimulusSeconds}>
      <TimerEditor value={q.timer} what="question" testId="question-timer" onChange={(t) => patch({ timer: t } as Partial<Question>)} />
      {/* a timed stimulus (a five-second test): the question's pictures and videos are shown for N seconds, then taken away; the question stays */}
      <label className="f" style={{ maxWidth: 420, marginTop: 10 }}>
        <span>Show this question's pictures and videos for a limited time (seconds — blank = no limit)</span>
        <input className="input" type="number" min={1} max={600} data-testid="stimulus-seconds" placeholder="e.g. 5 for a five-second test"
          value={(q.settings as { stimulusSeconds?: number }).stimulusSeconds ?? ""}
          onChange={(e) => patch({ settings: { ...q.settings, stimulusSeconds: e.target.value === "" ? undefined : Math.min(600, Math.max(1, Math.round(Number(e.target.value)))) } as never })} />
        <span className="muted" style={{ fontSize: 12 }}>After that the media is hidden and the respondent is told it was shown. Going back to the page does not show it again.</span>
      </label>
      </CollapsibleSection>
      )}

      {/* S5a (MM2-04): image zoom — the question's images (stimulus, text, options) open in an accessible lightbox */}
      {showSec("Image zoom") && (
      <CollapsibleSection id="image-zoom" title="Image zoom" active={!!q.settings.zoom && q.settings.zoom !== "off"}>
        <div className="card" style={{ padding: 10 }} data-testid="question-zoom">
          <label className="f"><span>Respondents can enlarge this question's images</span>
            <select className="select" data-testid="question-zoom-mode" value={q.settings.zoom ?? "off"}
              onChange={(e) => patchSettings({ zoom: e.target.value === "off" ? undefined : (e.target.value as "click" | "hover-magnifier") })}>
              <option value="off">Off</option>
              <option value="click">Click to open a zoomable lightbox</option>
              <option value="hover-magnifier">Hover magnifier (click still opens the lightbox)</option>
            </select></label>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            Applies to every image of this question, uploaded or by URL: the stimulus, images in the question text and
            instruction, option images and images inside option, row and column labels. Where a click already selects an
            answer, the image keeps selecting and gets a small Enlarge button. Each opening is counted in
            <code> ZOOMED_{q.code}</code> (embedded data, exported). Zoom 1–5×, pan, Esc closes; keyboard and touch work too.
          </div>
        </div>
      </CollapsibleSection>
      )}

      {/*
        * LOCATION — the `geo` response model's one configuration block. The
        * mode picks the renderer (pin / address / radius) over one stored shape;
        * the rest frames the map and bounds the radius (schema settings.geo*).
        */}
      {q.type === "geo" && showSec("Location / map") && (
      <CollapsibleSection id="geo" title="Location / map" active defaultOpen>
      <div className="card" style={{ padding: 10 }}>
        <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
          <label className="f" style={{ width: 200 }}><span>How the place is given</span>
            <select className="select" value={q.settings.geoMode ?? "pin"} data-testid="geo-mode"
              onChange={(e) => patch({ settings: { ...q.settings, geoMode: e.target.value as "pin" | "address" | "radius" } })}>
              <option value="pin">Pin on a map</option>
              <option value="address">Address search / typed</option>
              <option value="radius">Pin with a radius</option>
            </select></label>
          <label className="row" style={{ gap: 4, fontSize: 13, alignSelf: "end" }}>
            <input type="checkbox" checked={!!q.settings.allowGeolocation} data-testid="geo-allow-geolocation"
              onChange={(e) => patch({ settings: { ...q.settings, allowGeolocation: e.target.checked || undefined } })} /> offer "use my location"
          </label>
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 12, marginTop: 8 }}>
          <label className="f" style={{ width: 130 }}><span>Map centre latitude</span>
            <input className="input mono" type="number" step="0.0001" min={-90} max={90} value={q.settings.mapCenter?.lat ?? ""} data-testid="geo-center-lat"
              placeholder="e.g. 51.5"
              onChange={(e) => { const lat = e.target.value === "" ? undefined : Number(e.target.value); patch({ settings: { ...q.settings, mapCenter: lat == null ? undefined : { lat, lng: q.settings.mapCenter?.lng ?? 0 } } }); }} /></label>
          <label className="f" style={{ width: 130 }}><span>Map centre longitude</span>
            <input className="input mono" type="number" step="0.0001" min={-180} max={180} value={q.settings.mapCenter?.lng ?? ""} data-testid="geo-center-lng"
              placeholder="e.g. -0.12"
              onChange={(e) => { const lng = e.target.value === "" ? undefined : Number(e.target.value); patch({ settings: { ...q.settings, mapCenter: lng == null ? undefined : { lat: q.settings.mapCenter?.lat ?? 0, lng } } }); }} /></label>
          <label className="f" style={{ width: 110 }}><span>Initial zoom (1–19)</span>
            <input className="input" type="number" min={1} max={19} value={q.settings.mapZoom ?? ""} data-testid="geo-zoom"
              onChange={(e) => patch({ settings: { ...q.settings, mapZoom: e.target.value === "" ? undefined : Math.min(19, Math.max(1, Math.round(Number(e.target.value)))) } })} /></label>
        </div>
        {(q.settings.geoMode ?? "pin") === "radius" && (
          <div className="row" style={{ flexWrap: "wrap", gap: 12, marginTop: 8 }}>
            <label className="f" style={{ width: 130 }}><span>Radius min (m)</span>
              <input className="input" type="number" min={0} value={q.settings.radiusMinM ?? ""} data-testid="geo-radius-min"
                onChange={(e) => patch({ settings: { ...q.settings, radiusMinM: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) } })} /></label>
            <label className="f" style={{ width: 130 }}><span>Radius max (m)</span>
              <input className="input" type="number" min={0} value={q.settings.radiusMaxM ?? ""} data-testid="geo-radius-max"
                onChange={(e) => patch({ settings: { ...q.settings, radiusMaxM: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) } })} /></label>
            <label className="f" style={{ width: 130 }}><span>Radius default (m)</span>
              <input className="input" type="number" min={0} value={q.settings.radiusDefaultM ?? ""} data-testid="geo-radius-default"
                onChange={(e) => patch({ settings: { ...q.settings, radiusDefaultM: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) } })} /></label>
          </div>
        )}
        {(q.settings.geoMode ?? "pin") === "address" && (
          /* typed freely, stored as clean two-letter codes: the field shows what was kept, so a mistyped code visibly disappears */
          <label className="f" style={{ marginTop: 8, maxWidth: 420 }}>
            <span>Limit address suggestions to countries (two-letter codes, e.g. IN, US — blank = anywhere)</span>
            <AddressCountriesInput value={q.settings.addressCountries} onChange={(codes) => patch({ settings: { ...q.settings, addressCountries: codes.length ? codes : undefined } })} />
            <span className="muted" style={{ fontSize: 12 }}>With one country, a postal code typed on its own is looked up as that country's ZIP / PIN code.</span>
          </label>
        )}
        <label className="f" style={{ marginTop: 8 }}><span>Map tiles URL template (blank = OpenStreetMap; use a commercial provider at scale)</span>
          <input className="input mono" value={q.settings.mapTiles ?? ""} placeholder="https://…/{z}/{x}/{y}.png" data-testid="geo-tiles"
            onChange={(e) => patch({ settings: { ...q.settings, mapTiles: e.target.value || undefined } })} /></label>
        <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
          Exports as <code>{q.variableName}</code> (address or lat,lng), <code>{q.variableName}_LAT</code>, <code>{q.variableName}_LNG</code>
          {(q.settings.geoMode ?? "pin") === "radius" ? <>, <code>{q.variableName}_RADIUS_M</code></> : null}
          {(q.settings.geoMode ?? "pin") === "address" ? <>, <code>{q.variableName}_CITY</code>, <code>{q.variableName}_COUNTRY</code>, <code>{q.variableName}_POSTAL</code></> : null}.
          Distance between two places: <code>distance_km(Q1, Q2)</code> in a calculated question.
          {(q.settings.geoMode ?? "pin") === "address" ? " Suggestions appear as the respondent types once an address service is set up on the respondent app (GEOCODE_API_URL); without one the typed address is kept. Each suggestion request is metered as one address lookup." : ""}
        </div>
      </div>
      </CollapsibleSection>
      )}

      {/*
        * FOLLOW-UP PROBE — "tell me more" on an open end, asked after the page
        * is submitted, up to N times, without touching the flow. Configuration
        * on the question, not a question type (schema ProbeConfig).
        */}
      {(PROBE_TYPES as readonly string[]).includes(q.type) && showSec("Follow-up probe") && (
      <CollapsibleSection id="probe" title="Follow-up probe" active={!!q.probe}>
      <label className="row" style={{ gap: 4, fontSize: 13, marginBottom: 8 }}>
        <input type="checkbox" checked={!!q.probe} data-testid="probe-toggle"
          onChange={(e) => patch({ probe: e.target.checked ? { maxProbes: 1, minWords: 0, required: false } : undefined })} />
        ask a follow-up after this answer
      </label>
      {q.probe && (
        <div className="card" style={{ padding: 10 }}>
          <label className="f"><span>Wording (blank = the AI writes it from the answer)</span>
            <textarea className="ta" style={{ minHeight: 56 }} value={q.probe.prompt ?? ""} data-testid="probe-prompt"
              placeholder="You said “{answer}” — what made you feel that way?"
              onChange={(e) => patch({ probe: { ...q.probe!, prompt: e.target.value || undefined } })} /></label>
          {!q.probe.prompt && (
            <label className="f"><span>Instruction for the AI</span>
              <input className="input" value={q.probe.instruction ?? ""} data-testid="probe-instruction"
                placeholder="find out which part of the experience they mean"
                onChange={(e) => patch({ probe: { ...q.probe!, instruction: e.target.value || undefined } })} /></label>
          )}
          <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
            <label className="f" style={{ width: 120 }}><span>Most follow-ups</span>
              <input className="input" type="number" min={1} max={5} value={q.probe.maxProbes} data-testid="probe-max"
                onChange={(e) => patch({ probe: { ...q.probe!, maxProbes: Math.min(5, Math.max(1, Number(e.target.value) || 1)) } })} /></label>
            <label className="f" style={{ width: 160 }}><span>Only if the answer has ≥ words</span>
              <input className="input" type="number" min={0} value={q.probe.minWords} data-testid="probe-min-words"
                onChange={(e) => patch({ probe: { ...q.probe!, minWords: Math.max(0, Number(e.target.value) || 0) } })} /></label>
            <label className="row" style={{ gap: 4, fontSize: 13, alignSelf: "end" }}>
              <input type="checkbox" checked={q.probe.required}
                onChange={(e) => patch({ probe: { ...q.probe!, required: e.target.checked } })} /> answer required
            </label>
          </div>
          <div className="logic-rule" style={{ marginTop: 8 }}>
            <div className="logic-if">IF</div>
            <OptionalCondition label="ask only when these hold"
              hint="Nothing here means the follow-up is asked whenever the question was answered."
              workspace={{ title: "Follow-up probe — ask only when", subject: subjectOf(q), description: "Ask the follow-up only when the following condition is met:" }}
              value={q.probe.when} onChange={(c) => patch({ probe: { ...q.probe!, when: c } })} />
            <OptionalCondition label="stop probing once these hold"
              hint="Evaluated after every follow-up answer."
              workspace={{ title: "Follow-up probe — stop once", subject: subjectOf(q), description: "Stop probing once the following condition is met (checked after every follow-up answer):" }}
              value={q.probe.stopWhen} onChange={(c) => patch({ probe: { ...q.probe!, stopWhen: c } })} />
          </div>
          {lintProbeQuestion(q).map((m, i) => (
            <div key={i} className="muted" data-testid="probe-lint" style={{ fontSize: 12.5, color: "var(--c-warning-fg)", marginTop: 6 }}>{m}</div>
          ))}
          <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            Answers export as <code>{q.variableName}_PROBE_1</code>{q.probe.maxProbes > 1 ? ` … _PROBE_${q.probe.maxProbes}` : ""}, the wording asked as <code>{q.variableName}_PROBE_1_Q</code>. The programmed flow is not changed.
          </div>
        </div>
      )}
      </CollapsibleSection>
      )}

      {/*
        * AI CONVERSATION — what is different for THIS question in the AI
        * conversational survey: overrides, the spoken script, a speech
        * preview and an adaptive follow-up simulator. Survey-wide settings
        * live in Branding.
        */}
      {q.type !== "html" && showSec("AI conversation") && <AiQuestionSection q={q} patch={patch} />}

      {/* ASSESSMENT (K4 2026-10-25, ported 2026-10-29): the answer key, marks, topic and explanation — renders nothing unless the survey is a test/quiz and the question is a choice question */}
      {showSec("Assessment answer key") && <AssessmentQuestionSection q={q} patch={patch} />}

      {/*
        * OPTION GROUPS (§13–30), directly above Randomization on purpose.
        *
        * The two interact and a programmer needs to see that: when a question
        * has groups, the group order wins and the flat randomization below is
        * ignored, because a flat shuffle would move an item out of its group.
        * The lint inside the groups panel says so; putting them adjacent means
        * the setting that is being overridden is visible at the same time.
        */}
      {hasCap("randomization") && showSec("Option groups") && (
      <CollapsibleSection id="option-groups" title="Option groups" active={hasOptionGroups(q, "options")}>
      <OptionGroupsEditor q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {hasCap("randomization") && showSec("Randomization") && (
      <CollapsibleSection id="randomization" title="Randomization" active={q.randomization?.enabled ?? false}>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <label className="row" style={{ gap: 4 }}>
          <input type="checkbox" checked={q.randomization?.enabled ?? false}
            onChange={(e) => patch({
              randomization: { enabled: e.target.checked, scope: q.randomization?.scope ?? "options", method: q.randomization?.method ?? "shuffle" },
            })} />
          enabled
        </label>
        {q.randomization?.enabled && (
          <>
            <RandomizeAxes q={q} patch={patch} />
            <select className="select" value={q.randomization.method}
              onChange={(e) => patch({ randomization: { ...q.randomization!, method: e.target.value as any } })}>
              <option value="shuffle">shuffle</option><option value="rotate">rotate</option>
              <option value="reverse_half">reverse for half</option><option value="none">keep order</option>
            </select>
            {/* S4c (RK-04): opt-in — the order each respondent saw, stored as <VAR>_ORDER (exported) */}
            <label className="row" style={{ gap: 4, fontSize: 13 }} title={`Stores the order shown in ${q.variableName || q.code}_ORDER (rows: _ROW_ORDER, columns: _COL_ORDER) — a column in every export`}>
              <input type="checkbox" data-testid="record-order" checked={!!(q.settings as { recordOrder?: boolean }).recordOrder}
                onChange={(e) => patch({ settings: { ...q.settings, recordOrder: e.target.checked || undefined } as any })} />
              store the order shown
            </label>
            <label className="row" style={{ gap: 4, fontSize: 13 }}>
              show only
              <CountInput min={1} width={64}
                title="Present N randomly chosen items (anchored items always show)"
                value={q.randomization.pick}
                onChange={(v) => patch({
                  randomization: { ...q.randomization!, pick: v },
                })} />
              items
            </label>
          </>
        )}
      </div>
      {q.randomization?.enabled && (
        <>
          <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 8px" }}>
            Fix items in place with the <em>anchor top / anchor bottom</em> option flags —
            anchored items are never shuffled or dropped by “show only N”.
          </p>
          <div className="flabel">Conditional randomization — first matching rule wins</div>
          {(q.randomization.rules ?? []).map((rule, ri) => (
            <div key={rule.id} className="card" style={{ padding: 10 }}>
              <div className="row" style={{ marginBottom: 6, flexWrap: "wrap" }}>
                <span className="flabel" style={{ margin: 0 }}>WHEN</span>
                <span className="grow" />
                <select className="select" style={{ width: 130 }} value={rule.method ?? ""}
                  onChange={(e) => patch({
                    randomization: {
                      ...q.randomization!,
                      rules: q.randomization!.rules!.map((x, j) =>
                        j === ri ? { ...x, method: (e.target.value || undefined) as any } : x),
                    },
                  })}>
                  <option value="">method: inherit</option>
                  <option value="shuffle">shuffle</option><option value="rotate">rotate</option>
                  <option value="reverse_half">reverse half</option><option value="none">keep order</option>
                </select>
                <label className="row" style={{ gap: 4, fontSize: 13 }}>
                  pick
                  <CountInput min={1} width={60} value={rule.pick}
                    onChange={(v) => patch({
                      randomization: {
                        ...q.randomization!,
                        rules: q.randomization!.rules!.map((x, j) =>
                          j === ri ? { ...x, pick: v } : x),
                      },
                    })} />
                </label>
                <button className="btn small danger" onClick={() => patch({
                  randomization: {
                    ...q.randomization!,
                    rules: q.randomization!.rules!.filter((_, j) => j !== ri),
                  },
                })}>×</button>
              </div>
              <ConditionEditor value={rule.when}
                workspace={{ title: `Conditional randomization — rule ${ri + 1}`, subject: subjectOf(q), description: `Use this randomization for ${q.code} when the following condition is met (the first matching rule wins):` }}
                onChange={(when) => patch({
                  randomization: {
                    ...q.randomization!,
                    rules: q.randomization!.rules!.map((x, j) => (j === ri ? { ...x, when } : x)),
                  },
                })} />
            </div>
          ))}
          <button className="btn small" onClick={() => patch({
            randomization: {
              ...q.randomization!,
              rules: [...(q.randomization!.rules ?? []), {
                id: uid("rr"),
                when: { type: "group", op: "and", children: [] },
              }],
            },
          })}>
            + conditional rule (e.g. “if Q1 = A, use randomization set A”)
          </button>
        </>
      )}

      </CollapsibleSection>
      )}

      {/*
        * THE ANSWER LIST, AS ONE GROUP (2026-11-15). Carry-forward, list logic, masking and list operations all decide
        * which options a respondent sees; they sat apart under technical names, and nothing said in which order they
        * act or when two of them collide. They are now adjacent, numbered in the order the engine applies them, named
        * for what they do (the technical name kept in brackets), under one overview that states what is configured and
        * flags overlaps and contradictions. Each editor, and everything it stores, is unchanged.
        */}
      {(hasCap("list_logic") || hasCap("carry_forward")) && (showSec("Answer list rules") || showSec("Masking") || showSec("List logic") || showSec("List operations") || showSec("Carry-forward")) && (
        <AnswerListOverview q={q} />
      )}

      {hasCap("carry_forward") && showSec("Carry-forward") && (
      <CollapsibleSection id="carry-forward" title="1 · Copy the list from another question (carry-forward)" active={!!q.carryForward}>
      {q.carryForward ? <CarryForwardEditor q={q} patch={patch} /> : (
        <button className="btn small" disabled={s.def.questions.length < 2}
          onClick={() => patch({
            carryForward: {
              /* a source with a list to carry, when there is one (B47) */
              /* the nearest earlier multi-select (listGoals.ts); else a source with a list to carry, when there is one (B47) */
              sourceQuestionId: suggestListSource(s.def, q.id) ?? (s.def.questions.find((x) => x.id !== q.id && (shapeHasAxis(x, "options") || shapeHasAxis(x, "rows")))
                ?? s.def.questions.find((x) => x.id !== q.id)!).id,
              filter: "selected", into: carryForwardDestinations(q)[0]?.value ?? "options", keepOwn: false,
            },
          })}>
          + carry forward from another question
        </button>
      )}
      </CollapsibleSection>
      )}

      {hasCap("list_logic") && showSec("List logic") && (
      <CollapsibleSection id="list-logic" title="2 · Keep, remove or reorder by an earlier answer (list logic)" active={(q.listLogic?.length ?? 0) > 0}>
      <p className="muted" style={{ fontSize: 12.5, marginTop: -2 }}>
        {LIST_RULE_TOOLS["list-logic"].use} Rules apply in the order listed, before sorting and
        randomization. “Remove + shown” = show only items the respondent has not seen yet.
      </p>
      <ListLogicEditor q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {/* on a grid whose columns ARE its options (the answer scale) this is the
          column masking — one section, named for what the respondent sees (29-09 #2) */}
      {hasCap("list_logic") && showSec("Masking") && (
      <CollapsibleSection id="masking" title={gridAxes(q).columnMeaning === "option_code" ? "3 · Show a calculated set of columns (column masking)" : "3 · Show a calculated set (masking)"} active={!!q.mask}>
      <p className="muted" style={{ fontSize: 12.5, marginTop: -2 }} data-testid="masking-use">{LIST_RULE_TOOLS.masking.use}</p>
      <MaskingBuilder q={q} patch={patch} field="mask" />
      </CollapsibleSection>
      )}

      {hasCap("list_logic") && showSec("List operations") && (
      <CollapsibleSection id="list-operations" title="4 · Extra list steps (list operations)" active={(q.optionPipeline?.length ?? 0) > 0}>
      <p className="muted" style={{ fontSize: 12.5, marginTop: -2 }} data-testid="list-operations-use">
        {LIST_RULE_TOOLS["list-operations"].use} For “in either / in both / in one but not the other”, a calculated set (step 3) is simpler.
      </p>
      <ListOperationsEditor q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {/*
       * The identical mask engine, aimed at rows and columns instead of
       * options — shown only for question types that actually have them
       * (matrix/grid/composite), matching the universal masking brief's
       * "the UI shows only the dimensions this question type supports."
       *
       * "Actually have them" is a question about the question's SHAPE, not
       * about `rows.length`: a question whose type was changed away from a
       * matrix could still be carrying its old rows, and offering to mask
       * them built a mask over a list nothing renders.
       */}
      {/* every grid / matrix subtype with a column header (07-10 review, Prince #2) */}
      {headerRepeatApplies(q) && showSec("Header repeat") && (
      <CollapsibleSection id="header-repeat" title="Header repeat" active={q.settings.headerRepeat != null && q.settings.headerRepeat !== "off"}>
      <HeaderRepeatEditor q={q} patchSettings={patchSettings} />
      </CollapsibleSection>
      )}

      {shapeHasAxis(q, "rows") && q.rows.length > 0 && showSec("Row masking") && (
      <CollapsibleSection id="row-masking" title="Row masking (dynamic row sets)" active={!!q.rowMask}>
      <MaskingBuilder q={q} patch={patch} field="rowMask" />
      </CollapsibleSection>
      )}

      {shapeHasAxis(q, "columns") && q.columns.length > 0 && showSec("Column masking") && (
      <CollapsibleSection id="column-masking" title="Column masking (dynamic column sets)" active={!!q.columnMask}>
      <MaskingBuilder q={q} patch={patch} field="columnMask" />
      </CollapsibleSection>
      )}

      {/*
       * ITS OWN TOP-LEVEL SECTION, not nested inside masking — Auto Punch
       * targets any question type (numeric, hidden, matrix/composite cells,
       * not just the choice-like types masking applies to), so it is not
       * gated behind masking's capability check.
       */}
      {showSec("Select answers automatically (auto punch)") && (
      <CollapsibleSection id="auto-punch" title="Select answers automatically (auto punch)" active={(q.punches?.length ?? 0) > 0}>
      <PunchRules q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {showSec("Validation rules") && (
      <CollapsibleSection id="validation-rules" title="Validation rules" active={(q.validation?.length ?? 0) > 0}>
      <ValidationEditor q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {showSec("State") && (
      <CollapsibleSection id="state" title="State"
        active={q.settings.hidden || !!q.settings.defaultValue}>
      {/*
        * ONE SWITCH (brief 19/10/2026). "Read-only" was removed from here: it
        * made a question that could be seen and not answered, which nobody
        * wanted — what programmers want is a question respondents never see
        * that still runs its logic, and that is Hidden. The schema keeps
        * `readOnly` so an older definition still parses, and the renderer still
        * honours one that is set (inputs disabled) until the question is
        * edited; it simply cannot be set from here any more. Hidden controls
        * RESPONDENT visibility: the question stays visible in this builder, in
        * Preview, in test mode and on test links (purple, with its auto-punch
        * result), and is gone from the live link.
        */}
      <div className="row" style={{ flexWrap: "wrap" }}>
        <label className="row" style={{ gap: 4, fontSize: 13 }} title="Hidden from respondents on the live survey. Still shown — in a purple hidden-question theme, with its auto-punch result — in Preview, in test mode and on test links; its logic, auto-punch, piping and calculations keep running and the value is stored.">
          <input type="checkbox" checked={q.settings.hidden} data-testid="state-hidden"
            onChange={(e) => patch({ settings: { ...q.settings, hidden: e.target.checked } })} /> hidden
        </label>
        {q.settings.hidden && (
          <span className="muted" data-testid="state-hidden-note" style={{ fontSize: 12 }}>
            hidden from live respondents · visible in Preview / Test
          </span>
        )}
        {/* a definition saved before Read Only was removed may still carry it: say so, and offer the one way out */}
        {q.settings.readOnly && (
          <span className="muted" data-testid="state-legacy-readonly" style={{ fontSize: 12 }}>
            legacy read-only is on (inputs disabled) ·{" "}
            <button type="button" className="btn small" data-testid="state-clear-readonly"
              onClick={() => patch({ settings: { ...q.settings, readOnly: false } })}>clear</button>
          </span>
        )}
        {/* dictation is ON BY DEFAULT on every free-text field of a question (its text answer, its Other boxes, its text fields): the switch opts this question out */}
        {questionOffersSpeechInput(q) && (
          <label className="row" style={{ gap: 4, fontSize: 13 }} title="A microphone beside each free-text field when the respondent's browser can recognise speech (on the device — no audio is sent). The transcript is the ordinary text answer. On by default.">
            <input type="checkbox" checked={q.settings.speechInput !== false} data-testid="speech-input-toggle"
              disabled={s.def.deployment.speechInput === false}
              onChange={(e) => patchSettings({ speechInput: e.target.checked ? undefined : false })} /> allow dictation
            {s.def.deployment.speechInput === false && <span className="muted" data-testid="speech-input-survey-off"> (off for the whole survey — Survey settings)</span>}
          </label>
        )}
      </div>
      {questionOffersSpeechInput(q) && q.settings.speechInput !== false && s.def.deployment.speechInput !== false && (
        <label className="f" style={{ marginTop: 8 }}><span>Dictation language (BCP-47, blank = survey language)</span>
          <input className="input mono" value={q.settings.speechLang ?? ""} placeholder="en-GB, hi-IN, de-DE…"
            data-testid="speech-lang"
            onChange={(e) => patch({ settings: { ...q.settings, speechLang: e.target.value || undefined } })} /></label>
      )}
      {/* the question's own default — the same box every open field has (DefaultValueBox, A63), with the piped-text picker and an unresolved-token warning */}
      <DefaultValueBox def={s.def} q={q} label="Default / piped value" testId="question-default-value"
        accept={effectiveResponseModel(q) === "numeric" || effectiveResponseModel(q) === "allocation" ? "number" : "text"}
        value={q.settings.defaultValue}
        onChange={(next) => patch({ settings: { ...q.settings, defaultValue: next } })} />
      </CollapsibleSection>
      )}

      {/*
        * WHAT THE QUESTION IS FOR — the analysis framework, question by
        * question (the plan is in Intelligent → Analysis). Inferred until set.
        */}
      {showSec("Analysis") && (
      <CollapsibleSection id="analysis" title="Analysis" active={!!q.analysis}>
        <QuestionAnalysisSection q={q} patch={patch} />
      </CollapsibleSection>
      )}

      {/*
        * THE SAME STYLES, ANIMATIONS AND SCRIPTS the Intelligent copilot
        * creates (def.ux) — read and edited here, in place, through the same
        * gate; nothing here is a second copy.
        */}
      {showSec("Styles, animations & scripts") && (
      <CollapsibleSection id="ux" title="Styles, animations & scripts"
        active={uxItemsFor(s.def, { kind: "question", questionId: q.id }).length > 0 || !!q.customCss}>
        <UxItemsEditor scope={{ kind: "question", questionId: q.id }}
          intro="Scoped to this question (and its options). Created here or by Intelligent mode — the same settings, applied in preview and the live survey. Scripts here are the only place survey JavaScript lives: they can read the page with document.querySelector, listen for events and change classes and styles." />
        {/*
          * CUSTOM CSS stays, as plain CSS, because it has nothing to conflict
          * with. JavaScript does not: it used to have a field of its own here
          * ("Custom JavaScript"), run by a second engine. It is a script in
          * the list above now; a survey that had one was moved there on load.
          */}
        <div className="f" style={{ marginTop: 10 }}><span>Custom CSS (advanced — applies inside this question)</span>
          <CodeEditor language="css" value={q.customCss ?? ""} testId="custom-css" label={`${q.code} custom CSS`} minHeight={60} readOnly={s.readOnly}
            onChange={(v) => patch({ customCss: v || undefined })} /></div>
      </CollapsibleSection>
      )}

      {q.type === "custom_component" && showSec("Component code") && (
      <CollapsibleSection id="component-code" title="Component code" active={!!q.customJs || !!q.customHtml}>
        <p className="muted" style={{ fontSize: 12.5 }}>
          A Custom Component is the one question type whose JavaScript IS the question: it receives the component element and the answer, so it can read and write its own answer. Everything else uses scripts in Styles, animations &amp; scripts.
        </p>
        <ComponentKitSection q={q} patch={patch} readOnly={s.readOnly} />
        <div className="f"><span>Component HTML (the template your script drives)</span>
          <CodeEditor language="html" value={q.customHtml ?? ""} testId="component-html" label={`${q.code} component HTML`} minHeight={60} readOnly={s.readOnly}
            onChange={(v) => patch({ customHtml: v || undefined })} /></div>
        <ComponentJsField code={q.customJs ?? ""} label={`${q.code} component JavaScript`} readOnly={s.readOnly} itemKey={`component_js:${q.id}:js`} questionId={q.id}
          header={q.customJs ? <ScriptHealthChip scriptId={`uxb_component_${q.id}`} /> : null}
          onSave={(code) => patch({ customJs: code || undefined })} />
      </CollapsibleSection>
      )}

      {showSec("Notes") && (
      <CollapsibleSection id="notes" title="Notes" active={!!q.notes}>
        <label className="f"><span>Programmer notes</span>
          <textarea className="ta" value={q.notes ?? ""} data-testid="programmer-notes"
            onChange={(e) => patch({ notes: e.target.value || undefined })} /></label>
      </CollapsibleSection>
      )}
    </div>
    </LoopScopeProvider>
  );
}

/**
 * A Custom Component's JavaScript, saved only when the code gate passes (S0b D2) — the way UxItemsEditor saves a
 * behaviour script: typed into a draft, checked when the field is left (or "Save code"), refused with the reasons.
 * The same gate refuses it again before it runs and in Intelligent mode's set_custom_code.
 */
export function ComponentJsField({ code, onSave, label, readOnly, header, itemKey, questionId }: { code: string; onSave(code: string): void; label: string; readOnly?: boolean; header?: React.ReactNode; itemKey?: string; questionId?: string }) {
  const [draft, setDraft] = React.useState(code);
  const st = useStudio();
  const tools = useScriptTools({ itemKey: itemKey ?? null, code: draft, def: st.def, run: questionId ? { kind: "component", questionId } : null });
  const [errors, setErrors] = React.useState<string[]>([]);
  React.useEffect(() => { setDraft(code); setErrors([]); }, [code]);
  const dirty = draft !== code;
  const save = () => {
    if (!dirty) { setErrors([]); return; }
    const v = draft.trim() ? codeGate(draft, "component") : { ok: true, errors: [] as string[] };
    setErrors(v.errors);
    if (v.ok) onSave(draft);
  };
  return (
    <div>
      <div className="f"><span>Component JavaScript (receives el and api: api.getValue(), api.setValue(v), api.props for a kit's properties). Checked before it is saved and before it runs: it works on el and api — no window, constructor, network or storage; document only to create elements; loops stop after 100,000 rounds.</span>
        <CodeEditor language="js" kind="component" value={draft} testId="component-js" label={label} header={<>{header}{tools.buttons}</>} minHeight={90} readOnly={readOnly} extraDiagnostics={tools.diagnostics}
          onChange={setDraft} onCommit={save} />{tools.panels}</div>
      {dirty && <div className="row" style={{ gap: 6, marginTop: 4 }}>
        <button type="button" className="btn small primary" onClick={save} data-testid="component-js-save">Save code</button>
        <button type="button" className="btn small ghost" onClick={() => { setDraft(code); setErrors([]); }}>Discard changes</button>
      </div>}
      {errors.length ? (
        <div role="alert" data-testid="component-js-refused" style={{ color: "var(--danger, #b42318)", fontSize: 12.5, marginTop: 4 }}>
          Not saved — the script check refused it:
          <ul style={{ margin: "4px 0 0 18px" }}>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}

/** a free-typed list of country codes: what is typed stays in the box until it is left, then only the valid codes remain */
function AddressCountriesInput({ value, onChange }: { value: string[] | undefined; onChange(codes: string[]): void }) {
  const shown = (value ?? []).map((c) => c.toUpperCase()).join(", ");
  const [text, setText] = React.useState(shown);
  React.useEffect(() => { setText(shown); }, [shown]);
  const commit = () => { const codes = normaliseCountries(text); onChange(codes); setText(codes.map((c) => c.toUpperCase()).join(", ")); };
  return (
    <input className="input mono" value={text} placeholder="IN, US" data-testid="geo-address-countries"
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />
  );
}
