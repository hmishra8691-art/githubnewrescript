"use client";
import React from "react";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { passageTokens, highlightTagsOf, highlightUnitOf, highlightNotesOf, lintHighlighter, MAX_HIGHLIGHT_SENTENCES } from "@rescript/engine";

/**
 * Studio authoring for the Text Highlighter (engine textHighlight.ts).
 *
 * The passage, what a tap marks (a word or a sentence), whether a comment is asked for, and the "nothing stands
 * out" choice. The TAGS are the question's options, edited in the Tags section like any option list; here each
 * tag gets its direction — liked, disliked or neither — which is what the report's "net" is computed from.
 */
function HighlightSettings({ q, patch, patchSettings }: VariantSettingsProps) {
  const passage = passageTokens(q);
  const tags = highlightTagsOf(q);
  const problems = lintHighlighter(q);
  const st = q.settings as { passage?: string; highlightNone?: string | false };
  const noneOn = st.highlightNone !== false;
  const setValence = (code: string, valence: number) =>
    patch({ options: q.options.map((o) => (String(o.code) === code ? { ...o, meta: { ...(o.meta ?? {}), valence } } : o)) });

  return (
    <div data-testid="hl-settings">
      <label className="f"><span>Passage — the text respondents read and mark</span>
        <textarea className="input" rows={7} value={st.passage ?? ""} data-testid="hl-passage"
          onChange={(e) => patchSettings({ passage: e.target.value } as never)} /></label>
      <div className="muted" style={{ fontSize: 12.5, marginTop: -4 }} data-testid="hl-passage-stats">
        {passage.tokens.length} word{passage.tokens.length === 1 ? "" : "s"} in {passage.sentences.length} sentence{passage.sentences.length === 1 ? "" : "s"}.
        {" "}Each of the first {MAX_HIGHLIGHT_SENTENCES} sentences becomes a variable (<code>{q.variableName}_S1</code>…) for crosstabs.
        {" "}Changing the text after responses have come in sets those responses aside in the word-level results, so finish the text before fieldwork.
      </div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", marginTop: 10 }}>
        <label className="f" style={{ width: 220, marginBottom: 0 }}><span>A tap highlights</span>
          <select className="select" value={highlightUnitOf(q)} data-testid="hl-unit" onChange={(e) => patchSettings({ highlightUnit: e.target.value } as never)}>
            <option value="word">a word (drag for several with a mouse)</option>
            <option value="sentence">the whole sentence</option>
          </select></label>
        <label className="f" style={{ width: 220, marginBottom: 0 }}><span>Comment on each highlight</span>
          <select className="select" value={highlightNotesOf(q)} data-testid="hl-notes" onChange={(e) => patchSettings({ highlightNotes: e.target.value } as never)}>
            <option value="off">not asked</option>
            <option value="optional">optional</option>
            <option value="required">required</option>
          </select></label>
      </div>
      <label className="f" style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 }}>
        <input type="checkbox" checked={noneOn} data-testid="hl-none-on" onChange={(e) => patchSettings({ highlightNone: e.target.checked ? undefined : false } as never)} />
        <span>Offer “nothing stands out” — keeps people who marked nothing in the base of the percentages</span>
      </label>
      {noneOn && (
        <label className="f" style={{ maxWidth: 320 }}><span>Its wording</span>
          <input className="input" value={typeof st.highlightNone === "string" ? st.highlightNone : ""} placeholder="Nothing stands out" data-testid="hl-none-label"
            onChange={(e) => patchSettings({ highlightNone: e.target.value || undefined } as never)} /></label>
      )}
      <div className="f" style={{ marginTop: 6 }}>
        <span className="flabel">What each tag means in the report</span>
        {tags.length === 0 ? (
          <div className="muted" style={{ fontSize: 12.5 }} data-testid="hl-no-tags">No tags: a plain highlighter. Add tags in the Tags section to ask what a highlight means (for example Like and Dislike).</div>
        ) : (
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            {tags.map((t) => (
              <label key={t.code} className="f" style={{ width: 170, marginBottom: 0 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: t.color, display: "inline-block" }} />{t.label}</span>
                <select className="select" value={String(t.valence)} data-testid={`hl-valence-${t.code}`} onChange={(e) => setValence(t.code, Number(e.target.value))}>
                  <option value="1">counts as liked</option>
                  <option value="-1">counts as disliked</option>
                  <option value="0">neither</option>
                </select>
              </label>
            ))}
          </div>
        )}
      </div>
      {problems.length > 0 && <ul className="muted" data-testid="hl-problems" style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}

registerVariantSettings("texthighlight", (p) => <HighlightSettings {...p} />);
