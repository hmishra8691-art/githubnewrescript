"use client";
import React from "react";
import { useStudio } from "./store";
import {
  ALL_FIELDS, FIELD_GROUPS, FIELD_LABELS, EXPORT_PRESETS, PRESET_LABELS,
  matchPreset, type ExportFields, type PresetName,
} from "@rescript/exporters";

/**
 * Export the programmed survey.
 *
 * One configuration, two formats. Both are rendered on the server from the
 * definition currently in the editor — not from the last saved version — so
 * what you export is what you are looking at.
 *
 * Nothing is ticked on your behalf beyond the preset you pick: an export that
 * omits skip logic does so because it was not asked for, and the JSON says as
 * much in its own header rather than letting a reviewer assume the survey has
 * none.
 */
type PlatformFormat = "qsf" | "decipher" | "triples";
const PLATFORM_FORMATS: { id: PlatformFormat; label: string; hint: string }[] = [
  { id: "qsf", label: "Qualtrics (.qsf)", hint: "questions, codes, pages, simple logic" },
  { id: "decipher", label: "Decipher (.xml)", hint: "questions, codes, conditions, terminations" },
  { id: "triples", label: "Triple-S (.sss)", hint: "variables and codes only, no routing" },
];
interface PlatformResult {
  export: { fileName: string; mime: string; text: string; sentence: string; losses: { where: string; what: string; kind: "lost" | "weaker" }[] };
  check: { sentence: string; differences: string[] };
}
function download(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function ExportDialog({ onClose }: { onClose(): void }) {
  const s = useStudio();
  const [format, setFormat] = React.useState<"docx" | "json" | PlatformFormat>("docx");
  const [platform, setPlatform] = React.useState<PlatformResult | null>(null);
  const forPlatform = format !== "docx" && format !== "json";
  const [fields, setFields] = React.useState<ExportFields>(EXPORT_PRESETS.spec);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const preset = matchPreset(fields);
  const count = ALL_FIELDS.filter((f) => fields[f]).length;

  const toggle = (f: keyof ExportFields) => setFields((x) => ({ ...x, [f]: !x[f] }));

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (forPlatform) {
        /* another platform's format: the answer is the file AND what is not in it, read before it is downloaded */
        const r = await fetch(`/api/surveys/${s.surveyDbId ?? "sandbox"}/export/platform`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ definition: s.def, format }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error([j.error, ...(j.issues ?? [])].filter(Boolean).join(" — ") || `export failed (${r.status})`);
        setPlatform(j as PlatformResult);
        return;
      }
      const res = await fetch(`/api/surveys/${s.surveyDbId ?? "sandbox"}/export/survey`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ definition: s.def, fields, format, version: s.def.meta.version }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error([j.error, ...(j.issues ?? [])].filter(Boolean).join(" — ") || `export failed (${res.status})`);
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1]
        ?? `survey.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      s.toast(`Exported ${name}`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal export-modal" role="dialog" aria-label="Export survey"
        data-testid="export-dialog" onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: "0 0 12px" }}>Export survey</h3>

        <div className="flabel">Format</div>
        <div className="row" style={{ gap: 8, marginBottom: 6 }}>
          <label className={`move-opt fmt ${format === "docx" ? "on" : ""}`}>
            <input type="radio" name="fmt" checked={format === "docx"} onChange={() => setFormat("docx")} />
            <span><strong>Word (.docx)</strong><br />
              <span className="muted" style={{ fontSize: 12.5 }}>for review, QA and client handover</span></span>
          </label>
          <label className={`move-opt fmt ${format === "json" ? "on" : ""}`} data-testid="fmt-json">
            <input type="radio" name="fmt" checked={format === "json"} onChange={() => setFormat("json")} />
            <span><strong>JSON (.json)</strong><br />
              <span className="muted" style={{ fontSize: 12.5 }}>the structured definition</span></span>
          </label>
        </div>

        <div className="flabel" style={{ marginTop: 10 }}>For another platform</div>
        <div className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
          {PLATFORM_FORMATS.map((f) => (
            <label key={f.id} className={`move-opt fmt ${format === f.id ? "on" : ""}`} data-testid={`fmt-${f.id}`}>
              <input type="radio" name="fmt" checked={format === f.id} onChange={() => { setFormat(f.id); setPlatform(null); }} />
              <span><strong>{f.label}</strong><br />
                <span className="muted" style={{ fontSize: 12.5 }}>{f.hint}</span></span>
            </label>
          ))}
        </div>
        {forPlatform && (
          <div data-testid="export-platform">
            <p className="muted" style={{ fontSize: 13 }}>The file holds what the format can carry. Everything it cannot is listed before you download, and a rule that cannot be written exactly is left out, not approximated. The file has not been loaded into the other platform: check it there before fielding.</p>
            {platform && (
              <div data-testid="export-platform-result">
                <p data-testid="export-platform-sentence"><strong>{platform.export.sentence}</strong></p>
                <p className="muted" style={{ fontSize: 13 }} data-testid="export-platform-check">{platform.check.sentence}</p>
                {platform.check.differences.length > 0 && <ul style={{ fontSize: 13 }} data-testid="export-platform-diffs">{platform.check.differences.slice(0, 30).map((d) => <li key={d}>{d}</li>)}</ul>}
                {platform.export.losses.length > 0 && (
                  <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid var(--c-border)", borderRadius: 8, padding: "6px 10px" }}>
                    <table className="table" data-testid="export-platform-losses">
                      <thead><tr><th scope="col">Where</th><th scope="col">What is not in the file</th></tr></thead>
                      <tbody>{platform.export.losses.map((l, i) => <tr key={i} data-kind={l.kind}><th scope="row">{l.where}</th><td>{l.kind === "weaker" ? <span className="muted">Weaker: </span> : null}{l.what}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!forPlatform && <>
        <div className="flabel" style={{ marginTop: 10 }}>Preset</div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {(Object.keys(EXPORT_PRESETS) as PresetName[]).map((p) => (
            <button key={p} data-testid={`preset-${p}`}
              className={`btn small ${preset === p ? "primary" : ""}`}
              title={PRESET_LABELS[p].hint}
              onClick={() => setFields(EXPORT_PRESETS[p])}>
              {PRESET_LABELS[p].label}
            </button>
          ))}
          <span className="chip" data-testid="preset-state">
            {preset ? PRESET_LABELS[preset].label : "Custom"} · {count} field{count === 1 ? "" : "s"}
          </span>
        </div>

        <div className="flabel" style={{ marginTop: 12 }}>What should be included?</div>
        <div className="export-fields">
          {FIELD_GROUPS.map((g) => (
            <div key={g.title} className="export-group">
              <div className="eg-title">{g.title}</div>
              {g.fields.map((f) => (
                <label key={f} className="export-check">
                  <input type="checkbox" checked={fields[f]} data-testid={`field-${f}`}
                    onChange={() => toggle(f)} />
                  <span>{FIELD_LABELS[f]}</span>
                </label>
              ))}
            </div>
          ))}
        </div>

        </>}

        {format === "json" && count < ALL_FIELDS.length && (
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
            A filtered JSON export is for reading, not for re-importing — it is missing
            fields the survey needs. Choose <em>Full export</em> for a file that round-trips.
          </p>
        )}

        {error && <div className="chip warn" style={{ display: "block", marginTop: 10, padding: "7px 10px", whiteSpace: "normal" }}>{error}</div>}

        <div className="row" style={{ marginTop: 16, justifyContent: "flex-end" }}>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          {forPlatform && platform && <button className="btn primary" data-testid="export-platform-download" onClick={() => { download(platform.export.fileName, platform.export.text, platform.export.mime); s.toast(`Exported ${platform.export.fileName}`); }}>Download {platform.export.fileName}</button>}
          {!(forPlatform && platform) && <button className="btn primary" data-testid="do-export" onClick={run} disabled={busy || (!forPlatform && count === 0)}>
            {busy ? "Exporting…" : forPlatform ? "Write the file and list what is left out" : `Export ${format === "docx" ? "Word" : "JSON"}`}
          </button>}
        </div>
      </div>
    </div>
  );
}
