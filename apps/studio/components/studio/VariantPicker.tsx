"use client";
import { pairsFromOptions } from "@/lib/builder/pairwise";
import React from "react";
import type { Question, QuestionVariantDef } from "@rescript/schema";
import {
  questionTypeRegistry,
  variantRegistry,
  variantFamilies,
  pickerTypesOf,
  variantForLegacyType,
  resolveVariant, pickerFamilyOf } from "@rescript/schema";
import { migrateQuestionType, createQuestionFromVariant, withStarterOptions, type TypeMigration } from "@rescript/engine";
import { useStudio, uid } from "./store";
import { TypeChangeDialog } from "./TypeChangeDialog";

/**
 * Question Family → Variant selection (hierarchical picker) and the
 * variant switcher for existing questions, with safe-conversion rules:
 * same response model = silent, different = explicit warning; text,
 * options, ids, variables and compatible settings are always preserved.
 */

/** Apply a variant's defaults without clobbering anything the programmer
 *  already configured. */
export function applyVariantDefaults(q: Question, v: QuestionVariantDef): void {
  const d = v.defaults;
  if (!d) return;
  if (d.settings) q.settings = { ...d.settings, ...q.settings, ...pickDefined(d.settings, q.settings) } as any;
  if (d.options && q.options.length === 0) q.options = d.options.map((o) => ({ flags: [], ...o })) as any;
  if (d.rows && q.rows.length === 0) {
    /* a question converted into Pairwise Choice keeps its options, paired in order, rather than default pairs naming codes it may not have */
    q.rows = v.renderer === "pairwiseset" && q.options.length >= 2
      ? pairsFromOptions(q.options)
      : d.rows.map((r) => ({ flags: [], validation: [], required: false, ...r })) as any;
  }
  if (d.validation && q.validation.length === 0) q.validation = d.validation as any;
  if (d.instruction && !q.instruction) q.instruction = d.instruction;
  // recipe presets: a starter text and a follow-up probe already switched on
  if (d.text && !q.text) q.text = d.text;
  if (d.probe && !q.probe) q.probe = d.probe as any;
  if (d.ai && !q.ai) q.ai = d.ai as any;
  // a preset that randomizes (Matrix with Randomized Rows) switches it on unless the programmer already set it up
  if (d.randomization && !q.randomization?.enabled) q.randomization = { ...d.randomization } as any;
}

/** settings precedence: variant defaults fill gaps, explicit values win —
 *  except on fresh creation where defaults should land. */
function pickDefined(defaults: Record<string, unknown>, current: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(defaults)) {
    if (current[k] === undefined) out[k] = val;
  }
  return out;
}

/**
 * `naming` is what the new question is CALLED — its code and variable name.
 * A number is still accepted (`Q${n}`) so older callers keep working, but the
 * Studio passes `nextQuestionNaming(def)`, which looks at what the survey
 * already holds. Counting questions minted a second Q3 on any survey that had
 * ever had one deleted, and two questions named Q3 write the same export
 * columns — including `Q3_other`, which is how one question's "Other,
 * specify" text turns up under another in the data.
 */
export function createFromVariant(v: QuestionVariantDef, naming: number | { code: string; variableName: string }): Question {
  // one maker for every creator — the picker, the palette, the copilot (engine `createQuestionFromVariant`)
  /* a new choice question arrives with three starter options (engine withStarterOptions, audit 2026-11-07) */
  return withStarterOptions(createQuestionFromVariant(v, naming, uid), uid);
}


/* -------------------------------------------------------------- the picker */

/**
 * THE SURVEY MODE offered in the picker. "Voice Survey", "Conversational
 * Survey", "Adaptive Conversation" and "AI Conversational Survey" used to be
 * four cards patching four scattered layout switches; they are ONE setting of
 * the same survey — `branding.aiConversation` — so they are one card, offered
 * in both families a programmer would look in. It switches the interviewer on
 * with text + voice and adaptive follow-ups; Branding → AI Conversational
 * Survey holds every control. The older `layout.presentation` / `layout.voice`
 * fields are mirrored so nothing that reads them changes.
 */
export interface SurveyMode {
  id: string; families: string[]; name: string; description: string;
  apply(branding: Record<string, any>): void;
  toast: string;
}
export function applyAiConversationalMode(branding: Record<string, any>): void {
  const cur = (branding.aiConversation ?? {}) as Record<string, any>;
  branding.aiConversation = {
    ...cur,
    enabled: true,
    interaction: cur.interaction && cur.interaction !== "text" ? cur.interaction : "text_voice",
    conversation: "adaptive",
    adaptive: { ...(cur.adaptive ?? {}), enabled: true },
  };
  branding.layout = { ...(branding.layout ?? {}), presentation: "conversational", voice: { ...(branding.layout?.voice ?? {}), readAloud: true, dictation: true } };
}
export const SURVEY_MODES: SurveyMode[] = [
  {
    id: "mode.ai_conversational", families: ["ai", "conversational"], name: "AI Conversational Survey",
    description: "One AI interviewer for the whole survey: questions read aloud and answered by voice or text, one at a time in chat framing, with adaptive follow-ups. Interaction mode, conversation behaviour, the voice, dialect, guardrails and follow-up rules: Branding → AI Conversational Survey. Pages, logic and exports unchanged.",
    apply: applyAiConversationalMode,
    toast: "AI Conversational Survey on (text + voice, adaptive) — Branding → AI Conversational Survey to shape the interviewer",
  },
];

export function VariantPickerModal({ onPick, onMode, onClose }: {
  onPick(v: QuestionVariantDef): void;
  onMode?(m: SurveyMode): void;
  onClose(): void;
}) {
  /* a family withdrawn from the library (List / Form Fields, December 2026) is not listed; one with nothing yet still says "soon" */
  const families = variantFamilies().filter((f) => !f.withdrawn);
  const [family, setFamily] = React.useState(families[0]?.family ?? "single_select");
  /*
   * TYPES, EACH WITH ITS PRESETS — not a flat list (taxonomy audit, 2026-09-10).
   *
   * A flat list showed "Single-Line Text", "Email", "Phone", "URL", "ZIP",
   * "Company" as six peers, when five of them are the first one with a
   * validator switched on. It also scattered a type's starting points across
   * families: "Percentage Slider" sat under Numeric while the slider it is a
   * preset of sat under Slider. Now a family shows its TYPES as cards, and
   * each card carries its own "start from" row — including presets whose
   * registry entry lives in another family. One home per question.
   */
  const { types, crossPresets } = pickerTypesOf(family);
  const modes = SURVEY_MODES.filter((m) => m.families.includes(family));

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" style={{ width: 860, display: "grid", gridTemplateColumns: "230px 1fr", gap: 16, padding: 0, overflow: "hidden" }}
        onClick={(e) => e.stopPropagation()}>
        <div style={{ borderRight: "1px solid var(--border)", padding: "14px 0", maxHeight: "76vh", overflowY: "auto" }}>
          <div className="flabel" style={{ padding: "0 16px 6px" }}>Question family</div>
          {families.map((f) => (
            <button key={f.family}
              className={`nav-item ${family === f.family ? "active" : ""}`}
              data-testid={`picker-family-${f.family}`}
              onClick={() => setFamily(f.family)}>
              {f.familyLabel}
              <span className="nav-count">{f.stable > 0 ? f.stable : "soon"}</span>
            </button>
          ))}
        </div>
        <div style={{ padding: "14px 18px 18px 2px", maxHeight: "76vh", overflowY: "auto" }}>
          <div className="row" style={{ marginBottom: 8 }}>
            <div className="flabel" style={{ margin: 0 }}>
              {families.find((f) => f.family === family)?.familyLabel} — pick a question type
            </div>
            <span className="grow" />
            <button className="btn small" onClick={onClose}>close</button>
          </div>
          {types.map(({ type: v, presets }) => (
            /*
             * The card is the type's click target; the presets are a row
             * BESIDE it, not inside it. Putting buttons inside a clickable
             * card made "click the card" ambiguous — the first version did,
             * and a click in the middle of Single-Line Text picked URL.
             */
            <div key={v.id} className="picker-type" data-testid={`picker-type-${v.id}`} style={{ marginBottom: 8 }}>
              <div
                className="card selectable"
                data-testid={`picker-variant-${v.id}`} data-status={v.status}
                style={{ padding: "10px 14px", marginBottom: presets.length ? 4 : 0 }}
                onClick={() => onPick(v)}>
                <div className="card-title" style={{ fontSize: 14 }}>
                  {v.name}
                  <span className="chip" title="response data model">{v.responseModel.replace("_", " ")}</span>
                </div>
                <div style={{ color: "var(--subtle)", fontSize: 13, marginTop: 2 }}>{v.description}</div>
              </div>
              {presets.length > 0 && (
                <div className="row" style={{ gap: 6, flexWrap: "wrap", padding: "0 14px", alignItems: "baseline" }}
                  data-testid={`picker-presets-${v.id}`}>
                  <span className="muted" style={{ fontSize: 12 }}>Start from:</span>
                  {presets.map((p) => (
                    <button key={p.id} className="chip"
                      data-testid={`picker-variant-${p.id}`} data-status={p.status} data-preset-of={v.id}
                      title={p.description}
                      onClick={() => onPick(p)}>
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {/*
            * PRESETS REGISTERED HERE WHOSE TYPE LIVES ELSEWHERE — "Speech-to-Text
            * Response" is a Multi-Line Text with dictation on; the AI family's
            * entries are a calculated variable or an open end with a probe.
            * Found here, created as the thing they really are.
            */}
          {crossPresets.map(({ preset: v, parent }) => (
            <div key={v.id} className="picker-type" data-testid={`picker-type-${v.id}`} style={{ marginBottom: 8 }}>
              <div className="card selectable"
                data-testid={`picker-variant-${v.id}`} data-status={v.status} data-preset-of={parent.id}
                style={{ padding: "10px 14px" }}
                onClick={() => onPick(v)}>
                <div className="card-title" style={{ fontSize: 14 }}>
                  {v.name}
                  <span className="chip" title="what this creates">creates a {parent.name}</span>
                </div>
                <div style={{ color: "var(--subtle)", fontSize: 13, marginTop: 2 }}>{v.description}</div>
              </div>
            </div>
          ))}
          {/*
            * THE SURVEY MODE — an AI conversational survey is not a question but
            * the programmer looks for it here, so the family offers it as a card
            * that switches the interviewer on (Branding → AI Conversational Survey).
            */}
          {modes.map((m) => (
            <div key={m.id} className="picker-type" data-testid={`picker-type-${m.id}`} style={{ marginBottom: 8 }}>
              <div className="card selectable" data-testid={`picker-mode-${m.id}`} style={{ padding: "10px 14px" }}
                onClick={() => { onMode?.(m); }}>
                <div className="card-title" style={{ fontSize: 14 }}>
                  {m.name}
                  <span className="chip" title="a survey-wide setting, not a question">survey mode</span>
                </div>
                <div style={{ color: "var(--subtle)", fontSize: 13, marginTop: 2 }}>{m.description}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------- switcher (existing q) */

/**
 * The type-change machinery without the two selects, so a compact control
 * (a grid cell, a bulk bar) changes a question's type through exactly the
 * same migration and the same confirmation as the editor's switcher.
 */
export function useTypeSwitch(q: Question) {
  const s = useStudio();
  // a question saved against a retired duplicate resolves to its survivor, so
  // the switcher shows where that type lives now rather than a blank
  const current: QuestionVariantDef | undefined =
    resolveVariant(q.variant) ??
    (variantForLegacyType(q.type) ? variantRegistry.get(variantForLegacyType(q.type)!) : undefined);
  const offered = variantFamilies().filter((f) => f.stable > 0);
  /*
   * A preset lives under its PARENT type, which may sit in another family
   * (ranking.top_n's parent is ranking.click; slider.multi_attribute's is
   * matrix.slider_matrix). The switcher shows the parent's family and lists
   * types with their presets nested, exactly as the picker does — one home
   * per question, in both places.
   */
  const family = current ? pickerFamilyOf(current) : "single_select";
  const typesWithPresets = pickerTypesOf(family).types;
  /*
   * A question whose family is no longer offered (List / Form Fields) still
   * names its own family in the dropdown — otherwise the select would show
   * the first family in the list, which the question is not.
   */
  const own = offered.some((f) => f.family === family) ? undefined : variantFamilies().find((f) => f.family === family);
  const families = own ? [own, ...offered] : offered;

  /**
   * A TYPE CHANGE IS A SCHEMA CHANGE, and it happens in one place.
   *
   * `migrateQuestionType` (packages/engine/src/questionShape.ts) decides for
   * every field whether it is preserved, transformed, removed or reset —
   * against one declaration of what each response model reads, not against a
   * list of special cases maintained here. This component's job is only to
   * show that decision before applying it and to write the result.
   *
   * Nothing is computed twice: the question the dialog described is the
   * question that is stored, so what a person approved is what happens.
   */
  const [pending, setPending] = React.useState<{ migration: TypeMigration; to: QuestionVariantDef } | null>(null);

  const apply = (migration: TypeMigration, to: QuestionVariantDef) => {
    s.update((d) => {
      const i = d.questions.findIndex((x) => x.id === q.id);
      if (i < 0) return;
      d.questions[i] = migration.q;
      applyVariantDefaults(d.questions[i], to);
    });
    const lost = migration.changes.filter((c) => c.kind !== "transformed").length;
    s.toast(`Question type changed to ${to.name}${lost ? ` — ${lost} setting${lost === 1 ? "" : "s"} removed` : ""}`);
  };

  const switchTo = (to: QuestionVariantDef) => {
    const migration = migrateQuestionType(q, to);
    /*
     * ASK WHENEVER THE RESPONSE MODEL CHANGES, not merely when a setting is
     * being discarded.
     *
     * This gated on `changes.length === 0`, which lists the settings a
     * migration prunes. A freshly authored single-select carries no prunable
     * settings, so flipping it to a multi-select produced
     * `safe: false, changes: []` and applied with NO dialog at all — quietly
     * changing the shape of every answer already collected, from a code to a
     * list of codes. A stored `["1","3"]` then exports as the literal string
     * `1|3` in a column the codebook calls a single coded value.
     *
     * `migration.safe` is the response-model comparison itself
     * (`questionShape.ts:880`: `fromModel === toModel`) and is computed one
     * line away. It is the question the dialog is actually asking.
     */
    if (migration.safe && migration.changes.length === 0) { apply(migration, to); return; }
    setPending({ migration, to });
  };

  const dialog = pending ? (
    <TypeChangeDialog
      migration={pending.migration}
      toName={pending.to.name}
      onCancel={() => setPending(null)}
      onConfirm={() => { apply(pending.migration, pending.to); setPending(null); }}
    />
  ) : null;

  return { current, family, families, typesWithPresets, switchTo, dialog };
}

export function VariantSwitcher({ q }: { q: Question }) {
  const { current, family, families, typesWithPresets, switchTo, dialog } = useTypeSwitch(q);

  return (
    <>
      {dialog}
      <label className="f" style={{ width: 150, marginBottom: 0 }}><span>Family</span>
        <select className="select" data-testid="family-switcher" value={family}
          onChange={(e) => {
            const first = pickerTypesOf(e.target.value).types[0]?.type;
            if (first) switchTo(first);
          }}>
          {families.map((f) => <option key={f.family} value={f.family}>{f.familyLabel}</option>)}
        </select></label>
      <label className="f" style={{ width: 220, marginBottom: 0 }}><span>Question type</span>
        <select className="select" value={current?.id ?? ""} data-testid="variant-switcher"
          onChange={(e) => {
            const to = variantRegistry.get(e.target.value);
            if (to) switchTo(to);
          }}>
          {!current && <option value="">({q.type})</option>}
          {/* a variant no longer offered (`pickerReplacedBy`) still names itself, so the dropdown never shows a type the question is not */}
          {current && !typesWithPresets.some(({ type, presets }) => type.id === current.id || presets.some((p) => p.id === current.id)) && (
            <option value={current.id} data-testid="variant-current-legacy">{current.name}</option>
          )}
          {typesWithPresets.map(({ type, presets }) => (
            presets.length === 0
              ? <option key={type.id} value={type.id}>{type.name}</option>
              : (
                <optgroup key={type.id} label={type.name}>
                  <option value={type.id}>{type.name}</option>
                  {presets.map((pr) => <option key={pr.id} value={pr.id} data-preset-of={type.id}>↳ {pr.name}</option>)}
                </optgroup>
              )
          ))}
        </select></label>
    </>
  );
}
