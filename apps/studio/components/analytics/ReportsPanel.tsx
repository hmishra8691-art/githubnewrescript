"use client";
import { sessionBlocks, useSessionAnalyses } from "./SessionAnalysisBlocks";
import { StoryReports } from "./StoryStudio";
import React from "react";
import { reportAnalysisIds } from "@rescript/analytics";
import type { AnalysisDefinition, AnalysisResult, ChartSpec, DashboardBand, DashboardDefinition, DashboardWidget, ExportSettings, ReportBlock, ReportDefinition, ReportTheme } from "@rescript/analytics";
import { CHART_CATALOG, DEFAULT_EXPORT_SETTINGS, describeTemplate, compactLayout, describeDashboardTemplate, firstFreeSlot, layoutRows, normalizeLayout, placeWidget, scrimFor, templateKind, type LayoutBox, type ReportTemplate } from "@rescript/analytics";
import { AxApi, ApiError, type Row, type RunResult, timeAgo } from "./api";
import { ReportView } from "./ReportView";
import { ReportBuilderDialog } from "./ReportBuilderDialog";
import { ConflictDialog, ReportHistory, ReportNotes, type SaveConflict } from "./ReportCollab";
import { StoryPanel } from "./StoryPanel";
import { mapImagesOnScreen } from "./ResultView";
import { ICON_OPTIONS } from "./charts/Icons";
import { MediaUrlInput } from "../studio/MediaUrlInput";

/**
 * REPORT & DASHBOARD BUILDER (§12, §16, §17, §26, §34, §35). A report is an
 * ordered list of blocks over saved analyses; a dashboard is a grid of widgets.
 * Publishing freezes a version (definition + theme + computed results); share
 * links point at versions, never at the editable draft. The export dialog
 * hands the same definition and settings to the server-side PPT / Excel
 * builders.
 */

const uid = () => Math.random().toString(36).slice(2, 10);

export function ExportDialog({ api, reportId, analysisId, definition, chart, themes, versions, onClose }: { api: AxApi; reportId?: string; analysisId?: string; definition?: unknown; chart?: ChartSpec; themes: Row[]; versions?: number[]; onClose: () => void }) {
  const [settings, setSettings] = React.useState<ExportSettings>(DEFAULT_EXPORT_SETTINGS);
  const [themeId, setThemeId] = React.useState<string>("");
  const [version, setVersion] = React.useState<string>("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const inc = settings.include;
  const setInc = (k: keyof ExportSettings["include"], v: boolean) => setSettings({ ...settings, include: { ...inc, [k]: v } });
  const go = async () => {
    setBusy(true); setError(null);
    try {
      /*
       * §43 — PowerPoint has no map chart, so the deck used to substitute
       * ranked bars. The renderer on screen has already drawn the real map;
       * rastering it here is what lets the slide carry it. Only for pptx, and
       * only for what is actually rendered — an export started from a tab
       * where the report is not on screen simply sends nothing and the slide
       * falls back to the bars, as before.
       */
      const images = settings.format === "pptx" ? await mapImagesOnScreen() : {};
      const { notes } = await api.export({ format: settings.format, reportId, analysisId, definition, chart, themeId: themeId || null, settings, version: version ? Number(version) : undefined, ...(Object.keys(images).length ? { images } : {}) });
      /* downloaded — but if the file leaves something out, say so rather than closing on a bare success */
      if (notes.length) setNote(`Downloaded, with gaps: ${notes.join(" ")}`); else onClose();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()} data-testid="ax-export-dialog">
      <h2>Export</h2>
      <div className="ax-cust-grid">
        <label className="ax-field"><span>Format</span><div className="row"><label className="ax-toggle"><input type="radio" checked={settings.format === "pptx"} onChange={() => setSettings({ ...settings, format: "pptx" })} /> PowerPoint</label><label className="ax-toggle"><input type="radio" checked={settings.format === "xlsx"} onChange={() => setSettings({ ...settings, format: "xlsx" })} /> Excel</label></div></label>
        <label className="ax-field"><span>Theme</span><select className="select small" value={themeId} onChange={(e) => setThemeId(e.target.value)}><option value="">Report's theme / default</option>{themes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        {versions && versions.length > 0 && <label className="ax-field"><span>Version</span><select className="select small" value={version} onChange={(e) => setVersion(e.target.value)}><option value="">Live (current data)</option>{versions.map((v) => <option key={v} value={v}>Published v{v}</option>)}</select></label>}
      </div>
      <div className="flabel" style={{ marginTop: 8 }}>Include</div>
      <div className="ax-toggles">{([["executiveSummary", "Executive summary"], ["charts", "Charts"], ["tables", "Tables"], ["tests", "Statistical tests"], ["sampleProfile", "Sample profile"], ["methodology", "Methodology"], ["footnotes", "Footnotes"]] as [keyof ExportSettings["include"], string][]).map(([k, l]) => <label key={k} className="ax-toggle"><input type="checkbox" checked={inc[k]} onChange={(e) => setInc(k, e.target.checked)} /> {l}</label>)}</div>
      {settings.format === "pptx" ? (
        <div className="ax-cust-grid" style={{ marginTop: 8 }}>
          <label className="ax-field"><span>Slide size</span><select className="select small" value={settings.pptx?.slideSize ?? "16x9"} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, slideSize: e.target.value as "16x9" | "4x3" | "16x10" } })}><option value="16x9">16:9</option><option value="16x10">16:10</option><option value="4x3">4:3</option></select></label>
          <label className="ax-field"><span>Font</span><input className="input small" value={settings.pptx?.fontFamily ?? ""} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, fontFamily: e.target.value || undefined } })} placeholder="theme font" /></label>
          <label className="ax-field"><span>Footer</span><input className="input small" value={settings.pptx?.footer ?? ""} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, footer: e.target.value || undefined } })} placeholder="theme footer" /></label>
          <label className="ax-field"><span>Background</span><input className="input small" value={settings.pptx?.background ?? ""} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, background: e.target.value || undefined } })} placeholder="#ffffff" /></label>
          <label className="ax-field"><span>Chart height (in)</span><input className="input small" type="number" step={0.1} value={settings.pptx?.chartHeight ?? ""} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, chartHeight: e.target.value ? Number(e.target.value) : undefined } })} placeholder="3.7" /></label>
          <div className="ax-toggles"><label className="ax-toggle"><input type="checkbox" checked={settings.pptx?.sectionDividers !== false} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, sectionDividers: e.target.checked } })} /> Section dividers</label><label className="ax-toggle"><input type="checkbox" checked={settings.pptx?.slideNumbers !== false} onChange={(e) => setSettings({ ...settings, pptx: { ...settings.pptx, slideNumbers: e.target.checked } })} /> Slide numbers</label></div>
        </div>
      ) : (
        <div className="ax-cust-grid" style={{ marginTop: 8 }}>
          <label className="ax-field"><span>Summary sheet name</span><input className="input small" value={settings.xlsx?.sheetNames?.summary ?? ""} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, sheetNames: { ...settings.xlsx?.sheetNames, summary: e.target.value } } })} placeholder="Summary" /></label>
          <label className="ax-field"><span>Decimals</span><input className="input small" type="number" min={0} max={4} value={settings.xlsx?.decimals ?? 1} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, decimals: Number(e.target.value) } })} /></label>
          <label className="ax-field"><span>Percent format</span><select className="select small" value={settings.xlsx?.percentFormat ?? "0.0%"} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, percentFormat: e.target.value as "0%" | "0.0%" | "0.00%" } })}><option>0%</option><option>0.0%</option><option>0.00%</option></select></label>
          <label className="ax-field"><span>Table style</span><select className="select small" value={settings.xlsx?.tableStyle ?? "striped"} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, tableStyle: e.target.value as "plain" | "striped" | "bordered" } })}><option value="plain">Plain</option><option value="striped">Striped</option><option value="bordered">Bordered</option></select></label>
          <label className="ax-field"><span>Font</span><input className="input small" value={settings.xlsx?.fontFamily ?? ""} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, fontFamily: e.target.value || undefined } })} placeholder="theme font" /></label>
          <div className="ax-toggles"><label className="ax-toggle"><input type="checkbox" checked={settings.xlsx?.freezePanes !== false} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, freezePanes: e.target.checked } })} /> Freeze panes</label><label className="ax-toggle"><input type="checkbox" checked={settings.xlsx?.autoFilter !== false} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, autoFilter: e.target.checked } })} /> Auto-filter</label><label className="ax-toggle"><input type="checkbox" checked={settings.xlsx?.includeNotes !== false} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, includeNotes: e.target.checked } })} /> Notes</label><label className="ax-toggle"><input type="checkbox" checked={settings.xlsx?.includeMetadata !== false} onChange={(e) => setSettings({ ...settings, xlsx: { ...settings.xlsx, includeMetadata: e.target.checked } })} /> Metadata sheet</label></div>
        </div>
      )}
      <div className="row" style={{ marginTop: 14 }}>{error && <span className="ax-error" data-testid="ax-export-error">{error}</span>}{note && <span className="ax-warn" data-testid="ax-export-note">{note}</span>}<span className="grow" /><button className="btn" onClick={onClose}>{note ? "Close" : "Cancel"}</button><button className="btn primary" disabled={busy} onClick={go} data-testid="ax-export-go">{busy ? "Generating…" : "Generate export"}</button></div>
    </div></div>
  );
}

export function ShareDialog({ api, report, onClose, onCreated }: { api: AxApi; report: Row; onClose: () => void; onCreated: () => void }) {
  const [access, setAccess] = React.useState<"private" | "users" | "link">("link");
  const [permission, setPermission] = React.useState<"viewer" | "download">("viewer");
  const [emails, setEmails] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [expires, setExpires] = React.useState("");
  const [pin, setPin] = React.useState(true);
  const [label, setLabel] = React.useState("");
  const [link, setLink] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const create = async () => {
    setError(null);
    try {
      const r = await api.create("shares", { reportId: report.id, access, permission, emails: emails.split(/[,\s]+/).filter(Boolean), password: password || undefined, expiresAt: expires ? new Date(expires).toISOString() : null, pinVersion: pin, label: label || undefined });
      /* a link is only ever shown when the server returned one — never /share/undefined (audit R-10) */
      if (typeof r.item.token !== "string" || r.item.token.length < 16) throw new Error("The share was created but its link could not be read. Open Manage shared reports to copy it.");
      setLink(`${window.location.origin}/share/${r.item.token}`); onCreated();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()} data-testid="ax-share-dialog">
      <h2>Share “{report.name}”</h2>
      {!report.published_version ? <div className="ax-warnings">Publish a version first — a share link always shows a published snapshot, never the editable draft.</div> : <div className="muted" style={{ fontSize: 13 }}>Viewers get the read-only presentation of published version {report.published_version}. Editing the report later does not change what they see until you republish.</div>}
      <div className="flabel" style={{ marginTop: 10 }}>Sharing</div>
      <div className="ax-toggles"><label className="ax-toggle"><input type="radio" checked={access === "private"} onChange={() => setAccess("private")} /> Private (project members only)</label><label className="ax-toggle"><input type="radio" checked={access === "users"} onChange={() => setAccess("users")} /> Specific users</label><label className="ax-toggle"><input type="radio" checked={access === "link"} onChange={() => setAccess("link")} /> Anyone with the link</label></div>
      {access === "users" && <label className="ax-field"><span>Emails or user IDs (comma separated) — they sign in to view</span><textarea className="ta" rows={2} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="client@example.com, colleague@example.com" /></label>}
      <div className="ax-cust-grid">
        <label className="ax-field"><span>Permission</span><select className="select small" value={permission} onChange={(e) => setPermission(e.target.value as "viewer" | "download")}><option value="viewer">Viewer (view only)</option><option value="download">Download only (view + PPT / Excel)</option></select></label>
        <label className="ax-field"><span>Expires</span><input className="input small" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
        <label className="ax-field"><span>Password (optional)</span><input className="input small" type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="none" /></label>
        <label className="ax-field"><span>Label</span><input className="input small" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Client A" /></label>
      </div>
      <label className="ax-toggle"><input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> Pin to version {report.published_version ?? "—"} (unpinned links follow the latest published version when you republish)</label>
      {link && <div className="ax-link" data-testid="ax-share-link"><input className="input" readOnly value={link} onFocus={(e) => e.target.select()} /><button className="btn small" onClick={() => navigator.clipboard?.writeText(link)}>Copy</button></div>}
      <div className="row" style={{ marginTop: 14 }}>{error && <span className="ax-error">{error}</span>}<span className="grow" /><button className="btn" onClick={onClose}>Close</button>{!link && <button className="btn primary" disabled={!report.published_version} onClick={create} data-testid="ax-share-create">Create share link</button>}</div>
    </div></div>
  );
}

function BlockEditor({ block, analyses, onChange, onClose }: { block: ReportBlock | DashboardWidget; analyses: Row[]; onChange: (b: ReportBlock | DashboardWidget) => void; onClose: () => void }) {
  const b = block as Record<string, unknown> & { type: string };
  const set = (patch: Record<string, unknown>) => onChange({ ...(block as object), ...patch } as ReportBlock);
  const chartTypes = CHART_CATALOG;
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
      <h2>Edit {b.type.replace("_", " ")}</h2>
      {"title" in b || ["chart", "table", "kpi", "text", "section", "cover", "insights", "executive_summary", "methodology", "panel_grid"].includes(b.type) ? <label className="ax-field"><span>Title</span><input className="input" value={(b.title as string) ?? ""} onChange={(e) => set({ title: e.target.value })} /></label> : null}
      {(b.type === "cover" || b.type === "section") && <label className="ax-field"><span>Subtitle</span><input className="input" value={(b.subtitle as string) ?? ""} onChange={(e) => set({ subtitle: e.target.value })} /></label>}
      {b.type === "cover" && <label className="ax-field"><span>Author</span><input className="input" value={(b.author as string) ?? ""} onChange={(e) => set({ author: e.target.value })} /></label>}
      {b.type === "text" && <label className="ax-field"><span>Text (markdown: #, **bold**, - lists)</span><textarea className="ta" rows={6} value={(b.markdown as string) ?? (b.text as string) ?? ""} onChange={(e) => set(b.markdown !== undefined || !("text" in b) ? { markdown: e.target.value } : { text: e.target.value })} /></label>}
      {(b.type === "chart" || b.type === "table" || b.type === "kpi") && <label className="ax-field"><span>Analysis</span><select className="select" value={(b.analysisId as string) ?? ""} onChange={(e) => set({ analysisId: e.target.value })}><option value="">—</option>{analyses.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>)}</select></label>}
      {b.type === "chart" && <label className="ax-field"><span>Chart type</span><select className="select" value={((b.chart as ChartSpec | undefined)?.type) ?? "bar_vertical"} onChange={(e) => set({ chart: { ...((b.chart as ChartSpec) ?? { options: {} }), type: e.target.value } })}>{chartTypes.map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}</select></label>}
      {(b.type === "chart" || b.type === "table") && <label className="ax-field"><span>Caption</span><input className="input" value={(b.caption as string) ?? ""} onChange={(e) => set({ caption: e.target.value })} /></label>}
      {(b.type === "insights" || b.type === "executive_summary") && <div className="ax-field"><span>Analyses</span><div className="ax-chips">{analyses.map((a) => { const ids = (b.analysisIds as string[]) ?? []; const on = ids.includes(a.id); return <button key={a.id} type="button" className={`ax-chip ${on ? "on" : ""}`} onClick={() => set({ analysisIds: on ? ids.filter((x) => x !== a.id) : [...ids, a.id] })}>{a.name}</button>; })}</div></div>}
      {b.type === "executive_summary" && <label className="ax-field"><span>Introduction</span><textarea className="ta" rows={3} value={(b.text as string) ?? ""} onChange={(e) => set({ text: e.target.value })} /></label>}
      {/*
        * §37 — a panel grid: a headline sentence, then several analyses
        * side by side. Each panel is the same {analysis, chart or table}
        * shape a lone chart/table block already has, so a funnel next to
        * its sources — or eight small trend lines in a row — is built from
        * pieces this editor already knows how to offer, just one per panel.
        */}
      {b.type === "panel_grid" && <>
        <label className="ax-field"><span>Headline (the one-line takeaway shown above the panels)</span><textarea className="ta" rows={2} placeholder="e.g. Strong loyalty signals this brand's potential." value={(b.headline as string) ?? ""} onChange={(e) => set({ headline: e.target.value })} /></label>
        <label className="ax-field"><span>Columns</span><input className="input small" type="number" min={1} max={6} value={(b.columns as number) ?? ""} onChange={(e) => set({ columns: e.target.value ? Number(e.target.value) : undefined })} placeholder="auto" /></label>
        <div className="ax-field">
          <span>Panels</span>
          {(((b.panels as { id: string; analysisId: string; title?: string; caption?: string; chart?: ChartSpec }[]) ?? [])).map((pnl, i) => {
            const panels = (b.panels as typeof pnl[]) ?? [];
            const setPanel = (patch: Record<string, unknown>) => { const next = [...panels]; next[i] = { ...next[i], ...patch }; set({ panels: next }); };
            return (
              <div key={pnl.id} className="row ax-panel-row" style={{ gap: 4, marginBottom: 4, flexWrap: "wrap" }}>
                <input className="input small" style={{ maxWidth: 150 }} placeholder="Panel title" value={pnl.title ?? ""} onChange={(e) => setPanel({ title: e.target.value })} />
                <select className="select small" value={pnl.analysisId} onChange={(e) => setPanel({ analysisId: e.target.value })} data-testid="ax-panel-analysis">
                  <option value="">— pick an analysis —</option>
                  {analyses.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>)}
                </select>
                <select className="select small" data-testid="ax-panel-chart" value={pnl.chart?.type ?? ""} onChange={(e) => setPanel({ chart: e.target.value ? { ...(pnl.chart ?? { options: {} }), type: e.target.value } : undefined })}>
                  <option value="">Table</option>
                  {chartTypes.map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}
                </select>
                <button type="button" className="btn small ghost" onClick={() => set({ panels: panels.filter((_, j) => j !== i) })} title="Remove panel">×</button>
              </div>
            );
          })}
          <button type="button" className="btn small" data-testid="ax-panel-add" onClick={() => set({ panels: [...((b.panels as unknown[]) ?? []), { id: `pnl_${Math.random().toString(36).slice(2, 10)}`, analysisId: "", title: "" }] })}>+ panel</button>
          {!((b.panels as unknown[]) ?? []).length && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>No panels yet — add one and pick an analysis for it.</div>}
        </div>
      </>}
      {/*
        * §38 — the operational-dashboard widgets: a photo tile with an
        * overlay figure, a pictogram breakdown, a numbered process panel, and
        * an iconed ranked list. Modelled on the Forsta/Dapresy-style CX/EX
        * dashboards the team asked to match — the analytical chart/table/kpi
        * widgets above stay untouched; these are additional widget kinds
        * next to them.
        */}
      {b.type === "photo" && <>
        <MediaUrlInput label="Image" value={(b.imageUrl as string) ?? ""} onChange={(v) => set({ imageUrl: v })} accept={["image"]} testId="ax-photo-image" />
        <div className="ax-cust-grid">
          <label className="ax-field"><span>Overlay figure</span><input className="input" placeholder="e.g. 77%" value={(b.overlayValue as string) ?? ""} onChange={(e) => set({ overlayValue: e.target.value })} /></label>
          <label className="ax-field"><span>Trend chip</span><input className="input" placeholder="e.g. +2% / -2% / 0%" value={(b.overlayTrend as string) ?? ""} onChange={(e) => set({ overlayTrend: e.target.value })} /></label>
          <label className="ax-field"><span>Fit</span><select className="select" value={(b.fit as string) ?? "cover"} onChange={(e) => set({ fit: e.target.value })}><option value="cover">Fill (crop)</option><option value="contain">Letterbox (whole image)</option></select></label>
        </div>
      </>}
      {b.type === "icon_panel" && <>
        <label className="ax-field"><span>Analysis</span><select className="select" value={(b.analysisId as string) ?? ""} onChange={(e) => set({ analysisId: e.target.value })}><option value="">—</option>{analyses.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>)}</select></label>
        <label className="ax-field"><span>Icon</span><select className="select" data-testid="ax-icon-panel-icon" value={(b.icon as string) ?? "person"} onChange={(e) => set({ icon: e.target.value })}>{ICON_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
      </>}
      {b.type === "steps" && (
        <div className="ax-field">
          <span>Steps</span>
          {(((b.steps as { icon?: string; title: string; description?: string }[]) ?? [])).map((st, i) => {
            const steps = (b.steps as typeof st[]) ?? [];
            const setStep = (patch: Record<string, unknown>) => { const next = [...steps]; next[i] = { ...next[i], ...patch }; set({ steps: next }); };
            return (
              <div key={i} className="row ax-panel-row" style={{ gap: 4, marginBottom: 4, flexWrap: "wrap" }}>
                <select className="select small" data-testid="ax-step-icon" value={st.icon ?? ""} onChange={(e) => setStep({ icon: e.target.value || undefined })}>
                  <option value="">No icon</option>
                  {ICON_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
                <input className="input small" style={{ maxWidth: 160 }} placeholder="Step title" value={st.title} onChange={(e) => setStep({ title: e.target.value })} />
                <input className="input small" placeholder="Description (optional)" value={st.description ?? ""} onChange={(e) => setStep({ description: e.target.value })} />
                <button type="button" className="btn small ghost" onClick={() => set({ steps: steps.filter((_, j) => j !== i) })} title="Remove step">×</button>
              </div>
            );
          })}
          <button type="button" className="btn small" data-testid="ax-step-add" onClick={() => set({ steps: [...(((b.steps as unknown[]) ?? [])), { title: `Step ${(((b.steps as unknown[]) ?? []).length) + 1}` }] })}>+ step</button>
        </div>
      )}
      {b.type === "ranked_list" && <>
        <label className="ax-field"><span>Analysis</span><select className="select" value={(b.analysisId as string) ?? ""} onChange={(e) => set({ analysisId: e.target.value })}><option value="">—</option>{analyses.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>)}</select></label>
        <label className="ax-field"><span>Icon (optional)</span><select className="select" data-testid="ax-ranked-icon" value={(b.icon as string) ?? ""} onChange={(e) => set({ icon: e.target.value || undefined })}><option value="">No icon</option>{ICON_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
      </>}
      {/*
        * §36 — the methodology, in the team's own words.
        *
        * These fields replace the four lines of boilerplate the PowerPoint
        * export used to assert on every deck: who generated it, that
        * percentages are of valid responses, how the significance letters
        * work. The last two are true of how this platform computes and are
        * kept as the "standard notes" toggle. Everything above them is a
        * claim about THIS study — its fieldwork dates, its sample frame, its
        * weighting — which only the research team can make, and which a
        * client reading a table without it is reading wrong.
        */}
      {b.type === "methodology" && <>
        <div className="ax-cust-grid">
          <label className="ax-field"><span>Fieldwork from</span><input className="input" type="date" value={((b.fieldwork as { from?: string } | undefined)?.from) ?? ""} onChange={(e) => set({ fieldwork: { ...((b.fieldwork as object) ?? {}), from: e.target.value } })} /></label>
          <label className="ax-field"><span>to</span><input className="input" type="date" value={((b.fieldwork as { to?: string } | undefined)?.to) ?? ""} onChange={(e) => set({ fieldwork: { ...((b.fieldwork as object) ?? {}), to: e.target.value } })} /></label>
        </div>
        <label className="ax-field"><span>Sample frame</span><input className="input" placeholder="n = 1,004 UK adults 18+, nationally representative" value={(b.sampleFrame as string) ?? ""} onChange={(e) => set({ sampleFrame: e.target.value })} /></label>
        <label className="ax-field"><span>Weighting</span><input className="input" placeholder="Weighted to age, gender and region (ONS mid-2024)" value={(b.weighting as string) ?? ""} onChange={(e) => set({ weighting: e.target.value })} /></label>
        <label className="ax-field"><span>Notes</span><textarea className="ta" rows={3} placeholder="Anything a reader needs to know to read these numbers correctly — what was excluded, how a derived measure was built, a caveat about one question." value={(b.notes as string) ?? ""} onChange={(e) => set({ notes: e.target.value })} /></label>
        <div className="ax-field">
          <span>Your own rows</span>
          {((b.items as { label: string; value: string }[]) ?? []).map((it, i) => (
            <div className="row" key={i} style={{ gap: 4, marginBottom: 4 }}>
              <input className="input small" style={{ maxWidth: 160 }} placeholder="Label" value={it.label} onChange={(e) => { const items = [...((b.items as { label: string; value: string }[]) ?? [])]; items[i] = { ...items[i], label: e.target.value }; set({ items }); }} />
              <input className="input small" placeholder="Value" value={it.value} onChange={(e) => { const items = [...((b.items as { label: string; value: string }[]) ?? [])]; items[i] = { ...items[i], value: e.target.value }; set({ items }); }} />
              <button className="btn small ghost" onClick={() => set({ items: ((b.items as unknown[]) ?? []).filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button className="btn small" onClick={() => set({ items: [...(((b.items as unknown[]) ?? [])), { label: "", value: "" }] })}>+ row</button>
        </div>
        <label className="ax-toggle"><input type="checkbox" checked={b.includeStandardNotes !== false} onChange={(e) => set({ includeStandardNotes: e.target.checked })} /> Also show the standard statistical notes (base sizes, significance letters)</label>
      </>}
      {b.type === "page_break" && <p className="muted" style={{ fontSize: 13 }}>A page break has nothing to configure. It ends the page here — on screen, in print, and as a new slide in the PowerPoint export.</p>}
      {"w" in b && <div className="ax-cust-grid"><label className="ax-field"><span>Width (of 12)</span><input className="input small" type="number" min={2} max={12} value={b.w as number} onChange={(e) => set({ w: Number(e.target.value) })} /></label><label className="ax-field"><span>Height (rows)</span><input className="input small" type="number" min={2} max={10} value={b.h as number} onChange={(e) => set({ h: Number(e.target.value) })} /></label></div>}
      <div className="row" style={{ marginTop: 12 }}><span className="grow" /><button className="btn primary" onClick={onClose}>Done</button></div>
    </div></div>
  );
}

export function ReportsPanel({ api, analyses, themes, items, onChange, pendingAdd, clearPending, surveyTitle }: { api: AxApi; analyses: Row[]; themes: Row[]; items: Row[]; onChange: () => void; pendingAdd?: { analysis: Row; spec: ChartSpec } | null; clearPending?: () => void; surveyTitle: string }) {
  const [open, setOpen] = React.useState<Row | null>(null);
  const [def, setDef] = React.useState<ReportDefinition | DashboardDefinition | null>(null);
  const [results, setResults] = React.useState<Record<string, AnalysisResult>>({});
  const [loading, setLoading] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [versions, setVersions] = React.useState<Row[]>([]);
  const [viewVersion, setViewVersion] = React.useState<number | null>(null);
  /**
   * WHICH VERSION THE BODY IS ACTUALLY SHOWING (§35).
   *
   * `viewVersion` is the SELECTION — it changes the instant the dropdown
   * changes, so the control stays responsive. `shownVersion` is what has been
   * FETCHED AND RENDERED, and it is what labels the report.
   *
   * They were the same state, and that was wrong in a way that matters for a
   * versioning feature: selecting "Published v1" flipped the heading to
   * "Snapshot · v1" synchronously while `load()` was still in flight, so for
   * the length of that round trip the DRAFT's blocks sat under a snapshot
   * label — the reader was told they were looking at exactly what was
   * published while looking at unpublished edits. Splitting the two means the
   * label and the content can never disagree: until the snapshot is in hand
   * the body honestly reads "Live data", which is what it still is.
   */
  const [shownVersion, setShownVersion] = React.useState<number | null>(null);
  const [share, setShare] = React.useState(false);
  const [exp, setExp] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState<"report" | "dashboard" | null>(null);
  /* a story report open in its storyboard takes the whole panel */
  const [builder, setBuilder] = React.useState(false);
  const [storyOpen, setStoryOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  /* §36 — report templates, and the saved filters a viewer may switch */
  const [templates, setTemplates] = React.useState<ReportTemplate[]>([]);
  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  const [savedFilters, setSavedFilters] = React.useState<Row[]>([]);
  /** the numbers on screen come from the SAVED report; an unsaved change to what they are computed from (the report filter) makes them old */
  const [resultsOutdated, setResultsOutdated] = React.useState(false);
  const defRef = React.useRef(def); defRef.current = def;
  const viewVersionRef = React.useRef<number | null>(null); viewVersionRef.current = viewVersion;
  const isDash = open?.kind === "dashboard";
  const theme = (open?.theme_id ? (themes.find((t) => t.id === open.theme_id)?.theme as ReportTheme | undefined) : undefined) ?? null;

  /* only the newest load may land (version dropdown / save / filter can each start one) */
  const loadSeq = React.useRef(0);
  const load = React.useCallback(async (r: Row, version?: number | null) => {
    const mine = ++loadSeq.current;
    setLoading(true); setError(null);
    try {
      const res = await api.results(r.id, version ?? undefined);
      if (mine !== loadSeq.current) return;
      /* merge, don't replace: results the panel computed for blocks that are not saved yet must survive a reload */
      setResults((prev) => (version ? res.results : { ...prev, ...res.results }));
      setResultsOutdated(false);
      /*
       * The definition and the label it is shown under are set together, in
       * one commit, so the body is never a version other than the one it
       * claims to be.
       */
      if (version) { setDef(res.definition as ReportDefinition); setShownVersion(version); }
      else setShownVersion(null);
    } catch (e) { if (mine === loadSeq.current) setError((e as Error).message); } finally { if (mine === loadSeq.current) setLoading(false); }
  }, [api]);

  /** Results for analyses referenced by unsaved blocks: computed server-side per analysis. */
  /* one run per analysis at a time: a keystroke in a block title re-enters here while the first run is still out (audit F-1) */
  const ensuring = React.useRef<Set<string>>(new Set());
  const ensure = React.useCallback(async (ids: (string | undefined)[]) => {
    for (const id of ids) {
      if (!id || results[id] || ensuring.current.has(id)) continue;
      const a = analyses.find((x) => x.id === id); if (!a) continue;
      ensuring.current.add(id);
      try { const { result } = await api.run({ ...(a.definition as AnalysisDefinition), name: a.name }); setResults((r) => ({ ...r, [id]: result })); } catch (e) { setError((e as Error).message); } finally { ensuring.current.delete(id); }
    }
  }, [api, analyses, results]);

  const openReport = async (r: Row) => {
    setStoryOpen(false);
    setOpen(r); setDef(r.definition as ReportDefinition); setDirty(false); setViewVersion(null); setShownVersion(null); setMsg(null);
    await load(r);
    const v = await api.versions("reports", r.id).catch(() => ({ versions: [] })); setVersions(v.versions);
    /*
     * §36 — the templates and the workspace's saved FILTERS (not segments:
     * `analytics_segments` holds both, and only the filter kind can be
     * offered to a viewer, because a segment is a breakdown of the base and
     * a filter is a restriction of it).
     */
    api.reportTemplates().then((t) => setTemplates(t.templates ?? [])).catch(() => {});
    api.list("segments", "kind=filter").then((f) => setSavedFilters(f.items ?? [])).catch(() => {});
  };

  const applyTemplateTo = async (templateId: string, name: string) => {
    if (!open) return;
    if (dirty && !confirm("Apply the template over unsaved changes? Blocks that already point at an analysis are kept.")) return;
    try {
      const r = await api.applyReportTemplate(open.id, templateId);
      setDef(r.definition as ReportDefinition);
      setDirty(false);
      setTemplatesOpen(false);
      setMsg(`Applied “${name}”. Blocks that already had an analysis were kept; the rest are placeholders waiting for one.`);
      const fresh = await api.get("reports", open.id); setOpen(fresh.item);
      onChange();
    } catch (e) { setError((e as Error).message); }
  };

  const saveAsTemplate = async () => {
    if (!open) return;
    const name = prompt(`Name this ${isDash ? "dashboard" : "report"} shape, so the team can reuse it:`, `${open.name} shape`);
    if (!name?.trim()) return;
    if (dirty && !(await save())) return;
    try {
      await api.saveReportTemplate({ name: name.trim(), fromReportId: open.id });
      setMsg(`Saved “${name.trim()}” as a report template for this workspace. Analysis references were stripped — a template is a shape, not a study.`);
      const t = await api.reportTemplates(); setTemplates(t.templates ?? []);
    } catch (e) { setError((e as Error).message); }
  };

  React.useEffect(() => {
    if (pendingAdd && open && def && !isDash) {
      const blocks = (def as ReportDefinition).blocks;
      setDef({ ...(def as ReportDefinition), blocks: [...blocks, { id: uid(), type: "chart", title: pendingAdd.analysis.name, analysisId: pendingAdd.analysis.id, chart: pendingAdd.spec }] }); setDirty(true); clearPending?.();
      void ensure([pendingAdd.analysis.id]);
    }
  }, [pendingAdd, open, def, isDash, clearPending, ensure]);

  /* R11 — a save that met someone else's edit to the same block waits here for "keep mine" or "keep theirs" */
  const [conflict, setConflict] = React.useState<SaveConflict | null>(null);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const save = async (resolve?: "mine" | "theirs"): Promise<boolean> => {
    if (!open || !def) return false;
    setError(null);
    const sent = def;
    try {
      const r = await api.update("reports", open.id, { definition: sent, name: (sent as ReportDefinition).title || open.name, expectedUpdatedAt: (open as { updated_at?: string }).updated_at, ...(resolve ? { resolve } : {}) }) as { item: Row; merged?: { mine: string; theirs: string; notes: string[] } };
      setOpen(r.item); setConflict(null);
      /* R11 — the save was merged with someone else's: what is saved is not what was sent, so the editor takes the merged report */
      const wasMerged = !!r.merged && defRef.current === sent;
      if (wasMerged) setDef(r.item.definition as ReportDefinition);
      /* edits made while the save was in flight are still unsaved */
      setDirty(!wasMerged && defRef.current !== sent);
      setMsg(r.merged ? `Saved, and merged with someone else's changes. Theirs: ${r.merged.theirs} ${r.merged.notes.join(" ")}`.trim() : "Saved."); onChange();
      /* the saved report is what computes: refresh the numbers so they match what was just saved */
      /* by the time the save returns the researcher may be looking at a published version: that load must not be pre-empted */
      if (!viewVersionRef.current) void load(r.item);
      return true;
    } catch (e) {
      const b = e instanceof ApiError ? (e.body as { code?: string; conflicts?: SaveConflict["conflicts"]; mine?: string; theirs?: string }) : null;
      if (b?.code === "conflict" && b.conflicts) { setConflict({ conflicts: b.conflicts, mine: b.mine ?? "", theirs: b.theirs ?? "" }); return false; }
      setError((e as Error).message); return false;
    }
  };
  const publish = async () => {
    if (!open) return;
    setError(null); setMsg(null);
    /* a failed save must stop the publish: it would freeze the OLD saved definition and still say "Published" */
    if (dirty && !(await save())) return;
    const note = prompt("Version note (optional)") ?? undefined;
    try {
      let r;
      try { r = await api.publish(open.id, note); }
      catch (e) {
        const body = (e as ApiError).body as { problems?: string[]; canForce?: boolean } | undefined;
        if ((e as ApiError).status === 409 && body?.canForce && confirm(`${body.problems?.join("\n") ?? "This report looks blank."}\n\nPublish it anyway?`)) r = await api.publish(open.id, note, true);
        else throw e;
      }
      setMsg(`Published version ${r.version}. Share links pinned to older versions keep showing those; unpinned links now show v${r.version}.`);
      const v = await api.versions("reports", open.id); setVersions(v.versions);
      /* publishing touches the row (updated_at moves), and the next save compares against it: take the stored row, not a guess (audit R-8) */
      const stored = await api.get("reports", open.id).then((g: { item: Row }) => g.item).catch(() => null); setOpen(stored ?? { ...open, published_version: r.version }); onChange();
    } catch (e) { setError((e as Error).message); }
  };
  const create = async () => { if (!newName.trim() || !creating) return; try { const r = await api.create("reports", { name: newName.trim(), kind: creating, mode: "live" }); setCreating(null); setNewName(""); onChange(); await openReport(r.item); } catch (e) { setError((e as Error).message); } };

  /** every analysisId a block or widget touches — one per panel for a panel_grid — so `ensure` can fetch results for all of them. */
  const idsOf = (b: ReportBlock | DashboardWidget): (string | undefined)[] =>
    "panels" in b ? b.panels.map((pnl) => pnl.analysisId) : "analysisId" in b ? [b.analysisId] : "analysisIds" in b ? (b.analysisIds ?? []) : [];

  /* 2026-12-10: the project's analysed qualitative sessions, to add to a report as text blocks */
  const sessions = useSessionAnalyses(api.surveyId);
  const addBlock = (type: ReportBlock["type"]) => {
    if (!def || isDash) return;
    const first = analyses[0]?.id ?? "", firstName = analyses[0]?.name;
    const b: ReportBlock = type === "cover" ? { id: uid(), type, title: (def as ReportDefinition).title } : type === "section" ? { id: uid(), type, title: "New section" } : type === "text" ? { id: uid(), type, markdown: "Write here…" } : type === "page_break" ? { id: uid(), type } : type === "methodology" ? { id: uid(), type, title: "Methodology", includeStandardNotes: true, items: [] } : type === "chart" ? { id: uid(), type, title: firstName, analysisId: first, chart: { type: ((first ? (results[first] as RunResult | undefined)?.recommendations?.[0]?.type : undefined) ?? (analyses[0]?.kind === "nps" ? "gauge" : "bar_vertical")), options: {} } } : type === "table" ? { id: uid(), type, title: firstName, analysisId: first } : type === "kpi" ? { id: uid(), type, title: firstName, analysisId: first } : type === "insights" ? { id: uid(), type, analysisIds: analyses.slice(0, 3).map((a) => a.id) } : type === "panel_grid" ? { id: uid(), type, title: "Panel grid", headline: "", panels: [{ id: uid(), analysisId: first, title: firstName }, { id: uid(), analysisId: first, title: firstName }] } : { id: uid(), type: "executive_summary", analysisIds: analyses.slice(0, 5).map((a) => a.id) };
    setDef({ ...(def as ReportDefinition), blocks: [...(def as ReportDefinition).blocks, b] }); setDirty(true); setEditing(b.id);
    void ensure(idsOf(b));
  };
  const addWidget = (type: DashboardWidget["type"]) => {
    if (!def || !isDash) return;
    const noAnalysis = type === "text" || type === "filter" || type === "photo" || type === "steps";
    const wCols = type === "kpi" ? 3 : type === "photo" ? 4 : type === "steps" ? 8 : 6;
    const hRows = type === "kpi" ? 2 : type === "photo" ? 4 : type === "steps" ? 3 : type === "ranked_list" ? 5 : 4;
    const w: DashboardWidget = {
      id: uid(), type, analysisId: noAnalysis ? undefined : analyses[0]?.id,
      w: wCols, h: hRows,
      /* §40 — a new widget goes in the first gap it fits, not on top of whatever is at the origin */
      ...firstFreeSlot(normalizeLayout((def as DashboardDefinition).widgets ?? []), wCols, hRows),
      title: type === "text" ? "Summary" : undefined,
      text: type === "text" ? "Summary text…" : undefined,
      icon: type === "icon_panel" ? "person" : type === "ranked_list" ? undefined : undefined,
      steps: type === "steps" ? [{ title: "Step 1" }, { title: "Step 2" }, { title: "Step 3" }] : undefined,
      fit: type === "photo" ? "cover" : undefined,
    };
    setDef({ ...(def as DashboardDefinition), widgets: [...(def as DashboardDefinition).widgets, w] }); setDirty(true); setEditing(w.id); void ensure([w.analysisId]);
  };
  const items_ = isDash ? (def as DashboardDefinition | null)?.widgets ?? [] : (def as ReportDefinition | null)?.blocks ?? [];
  const setItems = (list: (ReportBlock | DashboardWidget)[]) => { setDef(isDash ? { ...(def as DashboardDefinition), widgets: list as DashboardWidget[] } : { ...(def as ReportDefinition), blocks: list as ReportBlock[] }); setDirty(true); };
  const [orderSaid, setOrderSaid] = React.useState("");
  const onBlockAction = (id: string, action: "up" | "down" | "remove" | "edit") => {
    const i = items_.findIndex((b) => b.id === id); if (i < 0) return;
    if (action === "edit") return setEditing(id);
    if (action === "remove") return setItems(items_.filter((b) => b.id !== id));
    /*
     * §40 — on a dashboard a widget's place is its x/y, not its index, so ↑ and
     * ↓ move it a row up or down the canvas. Swapping array positions would
     * look like the button did nothing, because the grid draws from the
     * coordinates and ignores the order entirely.
     */
    if (isDash) {
      const laid = normalizeLayout(items_ as DashboardWidget[]);
      const w = laid.find((x) => x.id === id)!;
      const y = Math.max(0, w.y + (action === "up" ? -1 : 1));
      if (y === w.y) return;
      return setItems(placeWidget(laid, id, { x: w.x, y, w: w.w, h: w.h }));
    }
    const j = action === "up" ? i - 1 : i + 1; if (j < 0 || j >= items_.length) return;
    const next = [...items_]; [next[i], next[j]] = [next[j], next[i]]; setItems(next);
  };

  /**
   * §40 — a widget was dragged or resized on the canvas.
   *
   * The move is applied to the NORMALIZED list, not the stored one. On a
   * dashboard saved before positioning existed every widget is still at 0,0
   * and only the renderer has flowed them; placing against the raw
   * coordinates would take the arrangement the person was looking at and
   * restack it into one column the instant they moved anything.
   */
  const onLayout = (id: string, box: LayoutBox) => setItems(placeWidget(normalizeLayout(items_ as DashboardWidget[]), id, box));
  const tidy = () => setItems(compactLayout(normalizeLayout(items_ as DashboardWidget[])));

  /** §41 — the scenery (hero, bands) lives on the definition, not in the widget list. */
  const setScenery = (patch: Partial<DashboardDefinition>) => { setDef({ ...(def as DashboardDefinition), ...patch }); setDirty(true); };
  const addBand = () => {
    /*
     * A new band covers the rows the canvas actually uses, so it is visible
     * the moment it is added. A band defaulted to 0–0 would be a one-row strip
     * behind the top of the dashboard and read as "nothing happened".
     */
    const rows = Math.max(1, layoutRows(normalizeLayout(items_ as DashboardWidget[])));
    const dd_ = def as DashboardDefinition;
    setScenery({ bands: [...(dd_.bands ?? []), { id: uid(), fromRow: 0, toRow: Math.min(rows - 1, 3) }] });
  };
  // drag-and-drop ordering
  const dragId = React.useRef<string | null>(null);
  const onDrop = (targetId: string) => { const from = items_.findIndex((b) => b.id === dragId.current), to = items_.findIndex((b) => b.id === targetId); if (from < 0 || to < 0 || from === to) return; const next = [...items_]; const [m] = next.splice(from, 1); next.splice(to, 0, m); setItems(next); };

  if (!open) return (
    <div className="ax-panel" data-testid="ax-reports">
      <StoryReports surveyId={api.surveyId} onOpen={setStoryOpen} />
      {!storyOpen && <>
      <div className="row" style={{ margin: "18px 0 10px" }}><h2 style={{ margin: 0 }}>Reports & dashboards</h2><span className="grow" /><button className="btn primary small" onClick={() => setBuilder(true)} data-testid="ax-build-report" title="Draft a report from your saved analyses, around an objective and key questions">✦ Build with Rescript</button><button className="btn small" onClick={() => setCreating("report")} data-testid="ax-new-report">+ Blank report</button><button className="btn small" onClick={() => setCreating("dashboard")} data-testid="ax-new-dashboard">+ Dashboard</button></div>
      {creating && <div className="card row"><input className="input" autoFocus placeholder={`${creating === "report" ? "Report" : "Dashboard"} name`} value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} data-testid="ax-report-name" /><button className="btn primary small" onClick={create} data-testid="ax-report-create">Create</button><button className="btn small" onClick={() => setCreating(null)}>Cancel</button></div>}
      {error && <div className="ax-error">{error}</div>}
      {builder && <ReportBuilderDialog api={api} analyses={analyses} onClose={() => setBuilder(false)} onCreated={(r) => { onChange(); void openReport(r); }} />}
      <div className="ax-cards">
        {items.map((r) => <div key={r.id} className="card selectable" onClick={() => openReport(r)} data-testid="ax-report-card"><div className="card-title">{r.kind === "dashboard" ? "▦" : "▤"} {r.name}</div><div className="muted" style={{ fontSize: 13 }}>{r.kind} · {r.mode} · {r.published_version ? `published v${r.published_version}` : "not published"} · updated {timeAgo(r.updated_at)}</div></div>)}
        {!items.length && <div className="muted">No reports yet. Create one, then add saved analyses as charts, tables and KPIs.</div>}
      </div>
      </>}
    </div>
  );

  const rd = def as ReportDefinition, dd = def as DashboardDefinition;
  const publishedVersions = versions.map((v) => v.version as number);
  return (
    <div className="ax-panel ax-report-builder" data-testid="ax-report-builder">
      <div className="ax-rb-bar">
        <button className="btn small" onClick={() => { if (!dirty || confirm("Discard unsaved changes?")) { setOpen(null); setDef(null); setStoryOpen(false); } }}>← Reports</button>
        <input className="input" value={(rd?.title as string) ?? open.name} onChange={(e) => { setDef({ ...(def as ReportDefinition), title: e.target.value }); setDirty(true); }} style={{ maxWidth: 300, fontWeight: 600 }} />
        {!isDash && <input className="input" placeholder="Subtitle" value={rd?.subtitle ?? ""} onChange={(e) => { setDef({ ...rd, subtitle: e.target.value }); setDirty(true); }} style={{ maxWidth: 240 }} />}
        <select className="select small" value={open.theme_id ?? ""} onChange={async (e) => { const r = await api.update("reports", open.id, { themeId: e.target.value || null }); setOpen(r.item); onChange(); }} title="Report theme"><option value="">Default theme</option>{themes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        {!isDash && <select className="select small" value={open.mode} onChange={async (e) => { const r = await api.update("reports", open.id, { mode: e.target.value }); setOpen(r.item); setDef({ ...rd, mode: e.target.value as "live" | "snapshot" }); onChange(); }} title="Live reports recompute on open; snapshot reports show the published version"><option value="live">Live report</option><option value="snapshot">Snapshot report</option></select>}
        <span className="grow" />
        {versions.length > 0 && <select className="select small" value={viewVersion ?? ""} onChange={(e) => { const v = e.target.value ? Number(e.target.value) : null; setViewVersion(v); if (v) void load(open, v); else { setShownVersion(null); setDef(open.definition as ReportDefinition); void load(open); } }} data-testid="ax-version-select"><option value="">Editing draft (live data)</option>{versions.map((v) => <option key={v.version} value={v.version}>Published v{v.version} · {new Date(v.published_at).toLocaleDateString()}</option>)}</select>}
        <button className="btn small" onClick={() => void save()} disabled={!dirty} data-testid="ax-report-save">{dirty ? "Save" : "Saved"}</button>
        <button className="btn small" onClick={() => setHistoryOpen(true)} data-testid="ax-report-history-open" title="Every save of this draft, with Restore">History</button>
        <button className="btn primary small" onClick={publish} data-testid="ax-report-publish">Publish {open.published_version ? `v${open.published_version + 1}` : "v1"}</button>
        <button className="btn small" onClick={() => setTemplatesOpen((o) => !o)} data-testid="ax-templates">Templates</button>
        {!isDash && <button className={`btn small ${storyOpen ? "primary" : ""}`} onClick={() => setStoryOpen((o) => !o)} data-testid="ax-story-toggle" title="The animated story of this report">{rd?.story ? "Story ●" : "Story"}</button>}
        <button className="btn small" onClick={() => setShare(true)} data-testid="ax-report-share">Share</button>
        <button className="btn small" onClick={async () => { /* the export reads the saved definition, so unsaved edits are saved first rather than silently left out (audit R-5) */ if (dirty && !(await save())) return; setExp(true); }} data-testid="ax-report-export">Export</button>
        {/*
          * §43 — a dashboard has no PowerPoint or Excel form: its tables,
          * ranked lists and pictogram panels are HTML, and there is no
          * rasteriser here to turn them into a picture. The browser lays the
          * whole thing out correctly already, so the honest route to a PDF is
          * its own print dialog, with a stylesheet that makes the result worth
          * keeping. Saying "Print / PDF" rather than "Export PDF" is the point:
          * it is what actually happens.
          */}
        {isDash && <button className="btn small" onClick={() => window.print()} data-testid="ax-dash-print"
          title="Opens your browser's print dialog — choose “Save as PDF” there. The canvas keeps its arrangement on the page.">Print / PDF</button>}
      </div>
      {resultsOutdated && <div className="ax-warn" data-testid="ax-report-outdated" style={{ margin: "6px 0" }}>Results are out of date — the filter changed. Save to recompute them with it.</div>}
      {(msg || error) && <div className={error ? "ax-error" : "ax-ok"} style={{ margin: "6px 0" }}>{error ?? msg}</div>}
      <div className="ax-rb-body">
        <aside className="ax-rb-side">
          <div className="flabel">Add {isDash ? "widget" : "block"}</div>
          <div className="ax-addlist">{isDash
            ? (["kpi", "chart", "table", "text", "filter", "photo", "icon_panel", "steps", "ranked_list"] as DashboardWidget["type"][]).map((t) => <button key={t} className="btn small" onClick={() => addWidget(t)} disabled={["icon_panel", "ranked_list", "kpi", "chart", "table"].includes(t) && !analyses.length} data-testid={`ax-add-widget-${t}`}>{t.replace("_", " ")}</button>)
            : (["cover", "executive_summary", "section", "chart", "table", "kpi", "panel_grid", "insights", "text", "methodology", "page_break"] as ReportBlock["type"][]).map((t) => <button key={t} className="btn small" onClick={() => addBlock(t)} disabled={["chart", "table", "kpi", "panel_grid", "insights", "executive_summary"].includes(t) && !analyses.length} data-testid={`ax-add-${t}`}>{t === "page_break" ? "page break" : t.replace("_", " ")}</button>)}</div>
          {!analyses.length && <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Save an analysis first to add charts, tables and KPIs.</div>}
          {!isDash && sessions.length > 0 && <div style={{ marginTop: 8 }} data-testid="ax-add-session">
            <div className="flabel">Add a qualitative session</div>
            <select className="input" value="" aria-label="Add a session's analysis" data-testid="ax-add-session-select" onChange={(e) => { const sid = e.target.value; if (!sid || !def) return; void sessionBlocks(api.surveyId, sid).then((blocks) => { setDef({ ...(def as ReportDefinition), blocks: [...(def as ReportDefinition).blocks, ...blocks] }); setDirty(true); }).catch((err) => setError((err as Error).message)); }}>
              <option value="">Choose a session…</option>
              {sessions.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </select>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Its analysis is added as a section of text blocks you can edit.</div>
          </div>}
          <div className="flabel" style={{ marginTop: 12 }} id="ax-order-label">Order (drag, or focus and press Alt + ↑ / ↓)</div>
          {/* #18: keyboard reordering beside drag and drop; the block order IS the order of the in-app view and of every export of this report */}
          <ol className="ax-order" aria-labelledby="ax-order-label">{items_.map((b, i) => <li key={b.id} draggable tabIndex={0} aria-label={`${i + 1} of ${items_.length}: ${b.type.replace("_", " ")} ${("title" in b && b.title) || ""}`.trim()}
            onKeyDown={(e) => { if (!isDash && (e.altKey || e.metaKey) && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); onBlockAction(b.id, e.key === "ArrowUp" ? "up" : "down"); setOrderSaid(`Moved to position ${Math.max(1, Math.min(items_.length, i + (e.key === "ArrowUp" ? 0 : 2)))} of ${items_.length}.`); const el = e.currentTarget; const to = e.key === "ArrowUp" ? i - 1 : i + 1; requestAnimationFrame(() => (el.parentElement?.children[to] as HTMLElement | undefined)?.focus()); } else if (e.key === "Enter") setEditing(b.id); }}
            onDragStart={() => { dragId.current = b.id; }} onDragOver={(e) => e.preventDefault()} onDrop={() => onDrop(b.id)} className={editing === b.id ? "on" : ""} onClick={() => setEditing(b.id)} data-testid="ax-order-item" data-id={b.id}><span className="ax-order-type">{b.type.replace("_", " ")}</span> {("title" in b && b.title) || ("analysisId" in b && b.analysisId ? analyses.find((a) => a.id === b.analysisId)?.name : "") || ""}</li>)}</ol>
          <span aria-live="polite" data-testid="ax-order-said" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>{orderSaid}</span>
          {!isDash && <>
            <div className="flabel" style={{ marginTop: 12 }}>Viewer segment switching</div>
            <div className="muted" style={{ fontSize: 12.5 }}>Segments a shared viewer may switch between (from analyses with segments). Empty = all available.</div>
            <div className="ax-chips">{[...new Set(Object.values(results).flatMap((r) => r.segments?.map((s) => s.name) ?? []))].map((s) => { const on = rd.viewerSegments?.includes(s); return <button key={s} type="button" className={`ax-chip ${on ? "on" : ""}`} onClick={() => { setDef({ ...rd, viewerSegments: on ? (rd.viewerSegments ?? []).filter((x) => x !== s) : [...(rd.viewerSegments ?? []), s] }); setDirty(true); }}>{s}</button>; })}</div>
            {/*
              * §36 — the filters a shared VIEWER may apply.
              *
              * Each one is computed when the report is published and frozen
              * beside the base numbers, so a client switching filter reads a
              * pre-computed answer rather than reaching the dataset. That is
              * why this is a list of allowed filters and not a filter builder
              * in the viewer — and why the count is worth knowing before
              * publishing, since each one is a full recompute.
              */}
            <div className="flabel" style={{ marginTop: 12 }}>Viewer filters</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              Saved filters a shared viewer may apply. Each is computed at publish time and frozen, so the shared page
              never touches response data.
            </div>
            <div className="ax-chips" data-testid="ax-viewer-filters">
              {savedFilters.map((f) => {
                const on = rd.viewerFilters?.includes(f.id);
                return <button key={f.id} type="button" className={`ax-chip ${on ? "on" : ""}`} data-testid={`ax-vf-${f.id}`}
                  onClick={() => { setDef({ ...rd, viewerFilters: on ? (rd.viewerFilters ?? []).filter((x) => x !== f.id) : [...(rd.viewerFilters ?? []), f.id] }); setDirty(true); }}>
                  {f.name}
                </button>;
              })}
              {!savedFilters.length && <span className="muted" style={{ fontSize: 12.5 }}>No saved filters yet — save one under Filters.</span>}
            </div>
            {(rd.viewerFilters?.length ?? 0) > 0 && (
              <div className="muted" style={{ fontSize: 12 }}>
                Publishing will compute {rd.viewerFilters!.length + 1} sets of results (the whole sample, plus each filter).
              </div>
            )}

            {/* R2 — minimum base and drill-down for shared viewers (dashboardData.ts); both frozen at publish */}
            <div className="flabel" style={{ marginTop: 12 }}>Minimum base for shared viewers</div>
            <div className="muted" style={{ fontSize: 12.5 }}>No figure from fewer people than this is shown on the shared page or in its downloads. Filters and drill-downs use 30 when this is empty.</div>
            <input className="input small" type="number" min={0} max={1000} style={{ width: 110 }} data-testid="ax-min-base"
              value={rd.minBase ?? ""} placeholder="not set"
              onChange={(e) => { const v = e.target.value.trim(); setDef({ ...rd, minBase: v === "" ? undefined : Math.max(0, Math.min(1000, Math.round(Number(v) || 0))) }); setDirty(true); }} />
            <div className="flabel" style={{ marginTop: 12 }}>Drill-down</div>
            <div className="muted" style={{ fontSize: 12.5 }}>One variable a shared viewer may open by value (at most 12 values, one per line as <code>code = label</code>). Each value is computed at publish time.</div>
            <input className="input small" placeholder="Variable, e.g. REGION" data-testid="ax-drill-var" value={rd.drillDown?.variable ?? ""}
              onChange={(e) => { const variable = e.target.value.trim(); setDef({ ...rd, drillDown: variable ? { variable, label: rd.drillDown?.label, values: rd.drillDown?.values ?? [] } : undefined }); setDirty(true); }} />
            {rd.drillDown && (
              <textarea className="input small" rows={4} data-testid="ax-drill-values" style={{ marginTop: 6 }}
                defaultValue={(rd.drillDown.values ?? []).map((v) => `${v.value} = ${v.label}`).join("\n")}
                onBlur={(e) => { const values = e.target.value.split(/\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [code, ...rest] = l.split("="); const c = code.trim(); return { value: /^-?\d+(\.\d+)?$/.test(c) ? Number(c) : c, label: (rest.join("=").trim() || c) }; }); setDef({ ...rd, drillDown: { ...rd.drillDown!, values } }); setDirty(true); }} />
            )}

            {/*
              * §36 — one filter applied to EVERY analysis in this report:
              * "the North region report". Merged in at compute time, so the
              * same saved analyses serve the national report and the regional
              * one instead of being duplicated and drifting apart.
              */}
            <div className="flabel" style={{ marginTop: 12 }}>This whole report is filtered to</div>
            <select className="select small" value={rd.filterId ?? ""} data-testid="ax-report-filter"
              onChange={(e) => { setDef({ ...rd, filterId: e.target.value || null }); setDirty(true); setResultsOutdated(true); }}>
              <option value="">The whole sample</option>
              {savedFilters.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>

            <div className="flabel" style={{ marginTop: 12 }}>Branding</div>
            <label className="ax-field"><span>Header</span><input className="input small" value={rd.branding?.header ?? ""} onChange={(e) => { setDef({ ...rd, branding: { ...rd.branding, header: e.target.value } }); setDirty(true); }} /></label>
            <label className="ax-field"><span>Footer</span><input className="input small" value={rd.branding?.footer ?? ""} onChange={(e) => { setDef({ ...rd, branding: { ...rd.branding, footer: e.target.value } }); setDirty(true); }} /></label>
            <label className="ax-toggle"><input type="checkbox" checked={rd.branding?.showLogo !== false} onChange={(e) => { setDef({ ...rd, branding: { ...rd.branding, showLogo: e.target.checked } }); setDirty(true); }} /> Show theme logo</label>
          </>}
          {isDash && <>
            <label className="ax-toggle" style={{ marginTop: 12 }}><input type="checkbox" checked={dd.crossFilter !== false} onChange={(e) => { setDef({ ...dd, crossFilter: e.target.checked }); setDirty(true); }} /> Cross-filter highlighting between charts</label>
            {/*
              * §40 — gaps on the canvas are kept, because an empty column
              * beside a KPI is usually a decision. Closing them is therefore
              * something the author asks for, not something that happens to
              * their layout while they are not looking.
              */}
            <div className="flabel" style={{ marginTop: 12 }}>Canvas</div>
            <div className="muted" style={{ fontSize: 12.5 }}>Drag a widget by its grip to move it, or its bottom-right corner to resize. Arrow keys nudge a focused widget; hold shift to resize.</div>
            <button className="btn small" style={{ marginTop: 6 }} onClick={tidy} data-testid="ax-dash-tidy">Tidy up — close vertical gaps</button>

            {/*
              * §41 — the hero banner. The scrim slider is offered rather than
              * assumed because the author picks the photograph after writing
              * the title and cannot know in advance whether theirs has a
              * bright sky exactly where the words go.
              */}
            <div className="flabel" style={{ marginTop: 12 }}>Hero banner</div>
            <MediaUrlInput label="Image" value={dd.hero?.imageUrl} accept={["image"]} testId="ax-hero-image"
              onChange={(v) => setScenery({ hero: { ...dd.hero, imageUrl: v } })} />
            <label className="ax-field"><span>Title</span><input className="input small" data-testid="ax-hero-title" value={dd.hero?.title ?? ""}
              onChange={(e) => setScenery({ hero: { ...dd.hero, title: e.target.value } })} placeholder="e.g. StayLux Resort — Berlin" /></label>
            <label className="ax-field"><span>Subtitle</span><input className="input small" value={dd.hero?.subtitle ?? ""}
              onChange={(e) => setScenery({ hero: { ...dd.hero, subtitle: e.target.value } })} /></label>
            <div className="ax-cust-grid">
              <label className="ax-field"><span>Height (rows)</span><input className="input small" type="number" min={1} max={12} value={dd.hero?.rows ?? 4}
                onChange={(e) => setScenery({ hero: { ...dd.hero, rows: Number(e.target.value) } })} /></label>
              <label className="ax-field"><span>Scrim ({scrimFor(!!dd.hero?.imageUrl, dd.hero?.scrim)}%)</span><input type="range" min={0} max={100} data-testid="ax-hero-scrim"
                value={scrimFor(!!dd.hero?.imageUrl, dd.hero?.scrim)} onChange={(e) => setScenery({ hero: { ...dd.hero, scrim: Number(e.target.value) } })} /></label>
              <label className="ax-field"><span>Align</span><select className="select small" value={dd.hero?.align ?? "left"}
                onChange={(e) => setScenery({ hero: { ...dd.hero, align: e.target.value as "left" | "center" } })}><option value="left">Left</option><option value="center">Centre</option></select></label>
            </div>
            {!!(dd.hero?.imageUrl || dd.hero?.title) && <button className="btn small ghost" onClick={() => setScenery({ hero: undefined })} data-testid="ax-hero-clear">Remove banner</button>}

            {/*
              * §41 — bands: a photograph behind a RANGE OF ROWS, so a cluster
              * of widgets sits on it. They are scenery, not widgets, so the
              * no-overlap rule leaves them alone — which is the whole point.
              */}
            <div className="flabel" style={{ marginTop: 12 }}>Background bands</div>
            <div className="muted" style={{ fontSize: 12.5 }}>A photograph or colour behind a range of canvas rows. Widgets sit on top of it.</div>
            {(dd.bands ?? []).map((b, i) => {
              const setBand = (patch: Partial<DashboardBand>) => {
                const next = [...(dd.bands ?? [])]; next[i] = { ...next[i], ...patch }; setScenery({ bands: next });
              };
              return (
                <div key={b.id} className="card" style={{ padding: 8, marginTop: 6 }} data-testid="ax-band-row">
                  <div className="row" style={{ gap: 4 }}>
                    <label className="ax-field" style={{ maxWidth: 90 }}><span>From row</span><input className="input small" type="number" min={0} data-testid="ax-band-from"
                      value={b.fromRow} onChange={(e) => setBand({ fromRow: Number(e.target.value) })} /></label>
                    <label className="ax-field" style={{ maxWidth: 90 }}><span>To row</span><input className="input small" type="number" min={0} data-testid="ax-band-to"
                      value={b.toRow} onChange={(e) => setBand({ toRow: Number(e.target.value) })} /></label>
                    <button className="btn small ghost" onClick={() => setScenery({ bands: (dd.bands ?? []).filter((_, j) => j !== i) })} title="Remove band">×</button>
                  </div>
                  <MediaUrlInput label="Image" value={b.imageUrl} accept={["image"]} testId={`ax-band-image-${i}`} onChange={(v) => setBand({ imageUrl: v })} />
                  <div className="row" style={{ gap: 4 }}>
                    <label className="ax-field"><span>Label</span><input className="input small" value={b.title ?? ""} onChange={(e) => setBand({ title: e.target.value })} /></label>
                    <label className="ax-field" style={{ maxWidth: 110 }}><span>Colour</span><input className="input small" value={b.color ?? ""} placeholder="#eef2f8" onChange={(e) => setBand({ color: e.target.value })} /></label>
                  </div>
                  <label className="ax-field"><span>Scrim ({scrimFor(!!b.imageUrl, b.scrim)}%)</span><input type="range" min={0} max={100}
                    value={scrimFor(!!b.imageUrl, b.scrim)} onChange={(e) => setBand({ scrim: Number(e.target.value) })} /></label>
                </div>
              );
            })}
            <button className="btn small" style={{ marginTop: 6 }} data-testid="ax-band-add" onClick={addBand}>+ band</button>
          </>}
          {versions.length > 0 && <><div className="flabel" style={{ marginTop: 12 }}>Published versions</div><ul className="ax-versions">{versions.map((v) => <li key={v.version}>v{v.version} · {new Date(v.published_at).toLocaleString()}{v.note ? ` — ${v.note}` : ""}{v.dataset?.responses != null ? ` · ${v.dataset.responses} responses` : ""}</li>)}</ul></>}
          {open?.id && <SchedulesCard surveyId={api.surveyId} reportId={String(open.id)} analyses={analyses.filter((a) => reportAnalysisIds(rd as ReportDefinition).includes(String(a.id)))} results={results} />}
        </aside>
        <div className="ax-rb-main">
          {loading && <div className="muted" style={{ padding: 8 }}>Computing…</div>}
          {!isDash && storyOpen && def && <StoryPanel api={api} reportId={open.id} story={rd.story} results={results} dirty={dirty} analysisIds={reportAnalysisIds(rd)} title={rd.title ?? open.name} onChange={(story) => { setDef({ ...rd, story }); setDirty(true); }} />}
          {!(storyOpen && !isDash) && def && <ReportView title={rd.title ?? open.name} subtitle={rd.subtitle} blocks={isDash ? undefined : rd.blocks} widgets={isDash ? dd.widgets : undefined} hero={isDash ? dd.hero : undefined} bands={isDash ? dd.bands : undefined} crossFilter={isDash ? dd.crossFilter !== false : false} results={results} theme={theme} mode={shownVersion ? "snapshot" : "live"} version={shownVersion} publishedAt={shownVersion ? versions.find((v) => v.version === shownVersion)?.published_at : undefined} branding={rd.branding} viewerSegments={rd.viewerSegments} onBlockAction={viewVersion ? undefined : onBlockAction} onLayout={isDash && !viewVersion ? onLayout : undefined} />}
        </div>
      </div>
      {editing && items_.find((b) => b.id === editing) && <BlockEditor block={items_.find((b) => b.id === editing)!} analyses={analyses} onChange={(nb) => { setItems(items_.map((b) => (b.id === nb.id ? nb : b))); void ensure(idsOf(nb)); }} onClose={() => setEditing(null)} />}
      {templatesOpen && (
        <div className="modal-back" onClick={() => setTemplatesOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="ax-template-dialog">
            <h3 style={{ marginTop: 0 }}>{isDash ? "Dashboard templates" : "Report templates"}</h3>
            <p className="muted" style={{ fontSize: 13 }}>
              The shape of a deliverable, without the study in it. Applying one keeps every {isDash ? "widget" : "block"} that already points at
              an analysis and leaves the rest as placeholders — so this is never the action that loses your work.
            </p>
            {/*
              * §42 — one gallery, filtered to the kind being edited. A report
              * template over a dashboard would replace its widgets with blocks
              * nothing can draw, so the wrong kind is not offered at all (and
              * the server refuses it too, for anyone who asks directly).
              */}
            <div className="ax-cards">
              {templates.filter((t) => templateKind(t) === (isDash ? "dashboard" : "report")).map((t) => (
                <div key={t.id} className="card" data-testid="ax-template-card">
                  <div className="card-title">{t.name}{t.builtIn ? <span className="chip" style={{ marginLeft: 6 }}>built in</span> : null}</div>
                  {t.description && <div className="muted" style={{ fontSize: 13 }}>{t.description}</div>}
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>{templateKind(t) === "dashboard" ? describeDashboardTemplate(t as never) : describeTemplate(t)}</div>
                  <div className="row" style={{ gap: 4, marginTop: 8 }}>
                    <button className="btn small primary" data-testid={`ax-apply-${t.id}`} onClick={() => void applyTemplateTo(t.id!, t.name)}>Apply</button>
                    {!t.builtIn && (
                      <button className="btn small ghost danger"
                        onClick={async () => { if (!confirm(`Remove the template “${t.name}”?`)) return; try { await api.removeReportTemplate(t.id!); setTemplates(templates.filter((x) => x.id !== t.id)); } catch (e) { setError((e as Error).message); } }}>
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {!templates.some((t) => templateKind(t) === (isDash ? "dashboard" : "report")) && (
                <div className="muted" style={{ fontSize: 13 }}>No {isDash ? "dashboard" : "report"} templates yet.</div>
              )}
            </div>
            <div className="row" style={{ marginTop: 12, gap: 6 }}>
              <button className="btn small" onClick={() => void saveAsTemplate()} data-testid="ax-save-template">Save this report&apos;s shape</button>
              <span className="grow" />
              <button className="btn small" onClick={() => setTemplatesOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
      {conflict && <ConflictDialog conflict={conflict} busy={false} onCancel={() => setConflict(null)} onResolve={(keep) => void save(keep)} />}
      {historyOpen && <ReportHistory surveyId={api.surveyId} reportId={open.id} canRestore={!dirty} onClose={() => setHistoryOpen(false)} onRestored={(item) => { setHistoryOpen(false); setOpen(item as Row); setDef((item as Row).definition as ReportDefinition); setDirty(false); setMsg("Restored. The report before the restore is still in the history."); onChange(); void load(item as Row); }} />}
      <ReportNotes surveyId={api.surveyId} reportId={open.id} block={editing ? (() => { const b = items_.find((x) => x.id === editing); return b ? { id: b.id, title: String(("title" in b && b.title) || b.type.replace(/_/g, " ")) } : null; })() : null} />
      {share && <ShareDialog api={api} report={open} onClose={() => setShare(false)} onCreated={onChange} />}
      {exp && <ExportDialog api={api} reportId={open.id} themes={themes} versions={publishedVersions} onClose={() => setExp(false)} />}
      <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{surveyTitle}</div>
    </div>
  );
}


/*
 * R5 + R6 — SCHEDULES: re-compute this report on a schedule (or now), render it, keep what changed since the last run,
 * and email the recipients; or watch one figure and email when it crosses a threshold. /api/surveys/[id]/report-schedules.
 */
function SchedulesCard({ surveyId, reportId, analyses, results }: { surveyId: string; reportId: string; analyses: Row[]; results: Record<string, AnalysisResult> }) {
  const [list, setList] = React.useState<Row[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<Row | null>(null);
  const base = `/api/surveys/${surveyId}/report-schedules`;
  const load = React.useCallback(async () => {
    try { const r = await fetch(`${base}?reportId=${reportId}`, { cache: "no-store" }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? `(${r.status})`); setList(j.schedules); setError(null); }
    catch (e) { setError((e as Error).message); setList([]); }
  }, [base, reportId]);
  React.useEffect(() => { void load(); }, [load]);
  const post = async (body: Record<string, unknown>, tag: string) => {
    setBusy(tag); setError(null);
    try { const r = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? `(${r.status})`); await load(); return j; }
    catch (e) { setError((e as Error).message); return null; } finally { setBusy(null); }
  };
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const metricsOf = (id: string) => { const r = results[id]; return r ? [...(r.chart.kpis ?? []).map((k) => k.label), ...(r.chart.categories ?? [])].slice(0, 40) : []; };
  const blank = { kind: "report", name: "Weekly update", cadence: "weekly", hourUtc: 7, weekday: 1, dayOfMonth: 1, format: "pptx", republish: false, recipients: "", alert: { analysisId: String(analyses[0]?.id ?? ""), metric: "", op: "above", threshold: 0 } };
  return (
    <div data-testid="ax-schedules">
      <div className="flabel" style={{ marginTop: 12 }}>Schedules and alerts</div>
      <div className="muted" style={{ fontSize: 12.5 }}>Re-computed from the data as it is at each run. The email says what changed and links to the file (sign-in needed); no file is attached. A schedule set to republish also publishes each run as a new version, so share links that follow the latest version show the fresh numbers.</div>
      {error && <div className="ax-error" style={{ fontSize: 12.5 }}>{error}</div>}
      {(list ?? []).map((s) => (
        <div key={String(s.id)} className="card" style={{ padding: 8, marginTop: 6, fontSize: 12.5 }}>
          <div className="row" style={{ gap: 6 }}><strong>{String(s.name)}</strong><span className="muted">{s.kind === "alert" ? "alert" : String(s.format).toUpperCase()} · {String(s.cadence)} · {String(s.hour_utc).padStart(2, "0")}:00 UTC</span><span className="grow" />
            <button className="btn small" disabled={!!busy} onClick={() => void post({ action: "run", id: s.id }, `run-${s.id}`)} data-testid="ax-schedule-run">{busy === `run-${s.id}` ? "Running…" : "Run now"}</button>
            <button className="btn small" disabled={!!busy} onClick={() => void post({ action: "delete", id: s.id }, `del-${s.id}`)}>Delete</button></div>
          <div className="muted">Next: {new Date(String(s.next_run_at)).toLocaleString()} · {(s.recipients as string[]).length} recipient{(s.recipients as string[]).length === 1 ? "" : "s"}
            {s.kind === "report" && "republish" in s && <> · <label title="Each run publishes a new version; share links that follow the latest version show it. Links pinned to a version do not change."><input type="checkbox" checked={s.republish === true} disabled={!!busy} data-testid="ax-schedule-republish-toggle"
              onChange={(e) => void post({ action: "save", id: s.id, reportId, name: s.name, kind: s.kind, cadence: s.cadence, hourUtc: s.hour_utc, weekday: s.weekday, dayOfMonth: s.day_of_month, format: s.format, recipients: s.recipients, shareId: s.share_id ?? undefined, enabled: s.enabled !== false, republish: e.target.checked }, `rep-${s.id}`)} /> republishes the shared report</label></>}</div>
          {((s.runs as Row[]) ?? []).slice(0, 3).map((r) => (
            <div key={String(r.id)} style={{ marginTop: 4 }}>
              <span className={`ax-status ${r.status === "ok" ? "active" : "revoked"}`}>{String(r.status)}</span> {new Date(String(r.ran_at)).toLocaleString()} — {String(r.headline ?? r.error ?? "")}
              {r.bytes ? <> · <a href={`${base}?file=${r.id}`}>file</a></> : null}{Number(r.delivered) ? ` · emailed ${r.delivered}` : ""}
            </div>
          ))}
        </div>
      ))}
      {!draft && <button className="btn small" style={{ marginTop: 6 }} onClick={() => setDraft(blank)} data-testid="ax-schedule-new">Add a schedule or alert</button>}
      {draft && (
        <div className="card" style={{ padding: 8, marginTop: 6, display: "grid", gap: 6, fontSize: 12.5 }}>
          <select className="select small" value={String(draft.kind)} onChange={(e) => setDraft({ ...draft, kind: e.target.value, name: e.target.value === "alert" ? "Alert" : "Weekly update" })}><option value="report">Send the report</option><option value="alert">Alert on a figure</option></select>
          <input className="input small" value={String(draft.name)} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Name" />
          <div className="row" style={{ gap: 6 }}>
            <select className="select small" value={String(draft.cadence)} onChange={(e) => setDraft({ ...draft, cadence: e.target.value })}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select>
            {draft.cadence === "weekly" && <select className="select small" value={Number(draft.weekday)} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })}>{days.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>}
            {draft.cadence === "monthly" && <input className="input small" type="number" min={1} max={31} style={{ width: 60 }} value={Number(draft.dayOfMonth)} onChange={(e) => setDraft({ ...draft, dayOfMonth: Number(e.target.value) })} />}
            <input className="input small" type="number" min={0} max={23} style={{ width: 60 }} value={Number(draft.hourUtc)} onChange={(e) => setDraft({ ...draft, hourUtc: Number(e.target.value) })} title="Hour, UTC" /><span className="muted">:00 UTC</span>
          </div>
          {draft.kind === "report" ? (
            <>
              <select className="select small" value={String(draft.format)} onChange={(e) => setDraft({ ...draft, format: e.target.value })}><option value="pptx">PowerPoint</option><option value="pdf">PDF</option><option value="docx">Word</option><option value="xlsx">Excel</option></select>
              <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={draft.republish === true} onChange={(e) => setDraft({ ...draft, republish: e.target.checked })} data-testid="ax-schedule-republish" />
                <span>Republish the shared report at each run <span className="muted">(a new version; links pinned to a version do not change; a blank or partial run is not published)</span></span></label>
            </>
          ) : (
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <select className="select small" value={String((draft.alert as Row).analysisId)} onChange={(e) => setDraft({ ...draft, alert: { ...(draft.alert as Row), analysisId: e.target.value, metric: "" } })}>{analyses.map((a) => <option key={String(a.id)} value={String(a.id)}>{String(a.name)}</option>)}</select>
              <select className="select small" value={String((draft.alert as Row).metric)} onChange={(e) => setDraft({ ...draft, alert: { ...(draft.alert as Row), metric: e.target.value } })}><option value="">Figure…</option>{metricsOf(String((draft.alert as Row).analysisId)).map((m) => <option key={m} value={m}>{m}</option>)}</select>
              <select className="select small" value={String((draft.alert as Row).op)} onChange={(e) => setDraft({ ...draft, alert: { ...(draft.alert as Row), op: e.target.value } })}><option value="above">goes above</option><option value="below">goes below</option></select>
              <input className="input small" type="number" style={{ width: 80 }} value={Number((draft.alert as Row).threshold)} onChange={(e) => setDraft({ ...draft, alert: { ...(draft.alert as Row), threshold: Number(e.target.value) } })} />
            </div>
          )}
          <textarea className="input small" rows={2} placeholder="Recipients' emails, separated by commas" value={String(draft.recipients)} onChange={(e) => setDraft({ ...draft, recipients: e.target.value })} />
          <div className="row" style={{ gap: 6 }}><span className="grow" /><button className="btn small" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn primary small" disabled={!!busy} onClick={async () => { const ok = await post({ action: "save", reportId, ...draft, recipients: String(draft.recipients).split(/[,\s]+/).filter(Boolean), alert: draft.kind === "alert" ? draft.alert : undefined, format: draft.kind === "report" ? draft.format : undefined, republish: draft.kind === "report" && draft.republish === true ? true : undefined }, "save"); if (ok) setDraft(null); }} data-testid="ax-schedule-save">Save</button></div>
        </div>
      )}
    </div>
  );
}
