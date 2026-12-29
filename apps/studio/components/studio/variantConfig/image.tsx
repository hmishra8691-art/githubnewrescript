"use client";
import React from "react";
import { AreaSettings } from "./hotspot";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { CountInput } from "../CountInput";
import { useStudio } from "../store";
import { questionsInFlowOrder, lintOwnImage } from "@rescript/engine";

/**
 * Studio authoring for the image family — see docs/VARIANT-BATCH.md §4.
 *
 * One block serves both variants that use the `annotate` renderer (Image
 * Annotation / Markup and Draw-on-Image): the stimulus image, which tools the
 * respondent is offered, and the ink.
 */

const TOOLS: { key: "pin" | "pen" | "highlight"; label: string; hint: string }[] = [
  { key: "pin", label: "Pin + comment", hint: "click places a numbered pin with a comment box" },
  { key: "pen", label: "Freehand pen", hint: "drag draws a thin line" },
  { key: "highlight", label: "Highlighter", hint: "drag draws a wide translucent line" },
];

function AnnotateSettings({ q, patchSettings }: VariantSettingsProps) {
  const s = useStudio();
  const tools = q.settings.tools ?? ["pin", "pen"];
  /* the respondent's own picture (engine clickAreas.ownImageOf): any upload question placed before this one */
  const from = (q.settings as { imageFrom?: string }).imageFrom;
  const order = questionsInFlowOrder(s.def).map((x) => x.id);
  const at = order.indexOf(q.id);
  const uploads = s.def.questions.filter((x) => x.type === "upload" && (order.indexOf(x.id) < at || at < 0 || x.id === from));
  const ownProblems = lintOwnImage(s.def, q, order);
  const toggle = (key: "pin" | "pen" | "highlight") => {
    const next = tools.includes(key) ? tools.filter((t) => t !== key) : [...tools, key];
    // with no tool at all the respondent cannot answer; keep at least one
    patchSettings({ tools: next.length ? next : [key] });
  };
  return (
    <>
      <label className="f"><span>Picture to mark up</span>
        <select className="select" data-testid="annot-image-source" value={from ? `own:${from}` : "fixed"}
          onChange={(e) => patchSettings({ imageFrom: e.target.value.startsWith("own:") ? e.target.value.slice(4) : undefined } as never)}>
          <option value="fixed">One picture, the same for everyone</option>
          {uploads.map((u) => <option key={u.id} value={`own:${u.id}`}>The respondent’s own picture, uploaded at {u.code}</option>)}
          {from && !uploads.some((u) => u.id === from) && <option value={`own:${from}`}>(an upload question that is no longer here)</option>}
        </select></label>
      {!from && (
        <label className="f"><span>Stimulus image URL</span>
          <input className="input" value={q.settings.imageUrl ?? ""}
            placeholder="https://…/image.jpg"
            data-testid="annot-image-url"
            onChange={(e) => patchSettings({ imageUrl: e.target.value || undefined })} /></label>
      )}
      {from && (
        <div className="muted" style={{ fontSize: 12.5 }} data-testid="annot-own-note">
          Each respondent marks up the first picture they uploaded there. A respondent who uploaded none is told so and has nothing to mark — make the upload required, or show this question only when it was answered.
          Marks are stored as positions on that respondent’s own picture, so the results count pins, strokes and comments; there is no shared image to map them on.
        </div>
      )}
      {!uploads.length && !from && <div className="muted" style={{ fontSize: 12.5 }}>To let respondents mark up a picture of their own, add a File Upload or Photo question before this one.</div>}
      {ownProblems.map((m) => <div key={m} className="chip warn" data-testid="annot-own-problem" style={{ whiteSpace: "normal" }}>{m.replace(/^[^:]+: /, "")}</div>)}

      <div className="f">
        <span className="flabel">Tools offered</span>
        <div className="row" style={{ flexWrap: "wrap", gap: 14 }}>
          {TOOLS.map((t) => (
            <label key={t.key} title={t.hint} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input type="checkbox" checked={tools.includes(t.key)}
                data-testid={`annot-tool-${t.key}`}
                onChange={() => toggle(t.key)} />
              {t.label}
            </label>
          ))}
        </div>
      </div>

      <div className="row">
        <label className="f"><span>Ink colour</span>
          <input className="input" type="color" style={{ width: 70, padding: 2 }}
            value={q.settings.penColor ?? "#e11d48"}
            data-testid="annot-pen-color"
            onChange={(e) => patchSettings({ penColor: e.target.value })} /></label>
        <label className="f"><span>Ink width (px)</span>
          <CountInput min={1} max={20} value={q.settings.penWidth ?? 3}
            onChange={(v) => patchSettings({ penWidth: v ?? 3 })} /></label>
      </div>

      {q.settings.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={q.settings.imageUrl} alt="stimulus preview"
          style={{ maxWidth: 320, borderRadius: 8, border: "1px solid var(--border)" }} />
      )}
      {!q.settings.imageUrl && (
        <div className="chip warn" data-testid="annot-no-image">
          Without an image the respondent sees only a message — add the stimulus URL above.
        </div>
      )}
    </>
  );
}

/* the same areas of interest a click question uses: the Image marks analysis reads pins, strokes and comments by area (December 2026, P1) */
registerVariantSettings("annotate", (p) => <><AnnotateSettings {...p} /><AreaSettings {...p} noTarget /></>);
