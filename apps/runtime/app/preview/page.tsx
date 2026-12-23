"use client";
import React from "react";
import { SurveyDefinition } from "@rescript/schema";
import { Runner } from "@/components/Runner";
import { respondentDefinition } from "@/lib/assessmentPayload";

/**
 * In-memory preview: the Studio posts the survey definition into this page
 * (postMessage or localStorage handoff). Nothing is written to the database —
 * ideal for instant iteration while programming.
 */
export default function PreviewPage() {
  const [def, setDef] = React.useState<SurveyDefinition | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /**
   * "Preview block": the Studio also sends `startAt` (a flow node id) and
   * `answers` (test values for the questions the block depends on). Both are
   * fixed for the life of the preview — the Runner is keyed on them so a new
   * block preview starts fresh while ordinary live edits keep the position.
   */
  const [entry, setEntry] = React.useState<{ startAt?: string; answers?: Record<string, unknown>; revision?: number | null } | null>(null);
  /** List Fill sample counters to decide against (a preview has no sample); optional, see RunnerProps.listFillCounts */
  const [listFillCounts, setListFillCounts] = React.useState<Record<string, Record<string, number>> | undefined>(undefined);
  /** quota counters to decide against (a preview has no sample); optional: absent = every cell is empty, as before */
  const [quotaCounts, setQuotaCounts] = React.useState<Record<string, Record<string, number>> | undefined>(undefined);
  /**
   * "AS A RESPONDENT" (hidden questions, brief 19/10/2026). By default a
   * preview is the programmer's view: hidden questions are shown in their
   * purple theme with their auto-punch result. The Studio's message may set
   * `respondentView: true` to see the page exactly as a live respondent will
   * — hidden questions gone, no chrome. It arrives with the definition, from
   * the Studio, never from this page's URL.
   */
  const [respondentView, setRespondentView] = React.useState(false);

  /**
   * The preview's own query string, handed to the survey as its URL
   * parameters.
   *
   * A survey that reads `?PANEL_ID=…` or `?REGION=uk` could not be previewed
   * with those values at all: the preview passed no parameters, so every
   * embedded field sourced from the URL came back empty and the piping,
   * branching and quotas that depend on them behaved as if the respondent had
   * arrived bare. Read once, on mount — a preview's URL does not change under
   * it, and re-reading would restart the interview.
   */
  const [urlParams] = React.useState<Record<string, string>>(() => {
    if (typeof window === "undefined") return {};
    return Object.fromEntries(new URLSearchParams(window.location.search).entries());
  });

  /**
   * The identification banner and the Runner's testing toolbar are two sticky
   * rows in one stack. Publishing the banner's measured height as
   * `--rs-stack-top` is what lets the toolbar park directly beneath it instead
   * of sliding underneath it and taking the device / Debug buttons with it.
   * Measured rather than hard-coded because the banner wraps to two lines on a
   * narrow window.
   */
  const barRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    if (!el) { root.style.removeProperty("--rs-stack-top"); return; }
    const measure = () => root.style.setProperty("--rs-stack-top", `${Math.round(el.getBoundingClientRect().height)}px`);
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); root.style.removeProperty("--rs-stack-top"); };
  });

  React.useEffect(() => {
    const tryLoad = (raw: unknown) => {
      const parsed = SurveyDefinition.safeParse(raw);
      if (parsed.success) { setDef(parsed.data); setError(null); }
      else setError(parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
    };
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === "rescript:preview" && e.data.definition) {
        tryLoad(e.data.definition);
        if (e.data.listFillCounts && typeof e.data.listFillCounts === "object") setListFillCounts(e.data.listFillCounts);
        /* 2026-12-25: a preview can be told how full the quotas are, so "this cell is full" can be walked through (what a respondent is shown, where they are sent) without a database */
        if (e.data.quotaCounts && typeof e.data.quotaCounts === "object") setQuotaCounts(e.data.quotaCounts);
        if (typeof e.data.respondentView === "boolean") setRespondentView(e.data.respondentView);
        if (e.data.startAt !== undefined || e.data.answers !== undefined) {
          setEntry({ startAt: e.data.startAt || undefined, answers: e.data.answers ?? undefined, revision: e.data.revision ?? null });
        }
      }
    };
    window.addEventListener("message", onMsg);
    // NOTE: an earlier build read a "rescript_preview_definition" key from
    // localStorage here. Nothing has ever written it, and a stale value would
    // have clobbered the definition the Studio had just pushed. Removed —
    // postMessage is the only channel.
    // announce readiness to opener
    window.opener?.postMessage({ type: "rescript:preview-ready" }, "*");
    window.parent?.postMessage({ type: "rescript:preview-ready" }, "*");
    return () => window.removeEventListener("message", onMsg);
  }, []);

  if (error) {
    return (
      <div className="rs-shell"><div className="rs-card">
        <h2>Definition failed validation</h2><pre style={{ whiteSpace: "pre-wrap" }}>{error}</pre>
      </div></div>
    );
  }
  if (!def) {
    return (
      <div className="rs-shell"><div className="rs-card rs-end">
        <h2>Waiting for survey definition…</h2>
        <p style={{ color: "var(--rs-subtle)" }}>Open this page from the Studio&apos;s Preview button.</p>
      </div></div>
    );
  }
  /**
   * A preview you cannot identify is a preview you cannot trust. The banner
   * names the definition on screen — version and when it was last saved — so
   * "am I looking at my change?" is answerable without guessing.
   */
  const respondentPreviewDef = stripForRespondent(def);
  const saved = def.meta.updatedAt
    ? new Date(def.meta.updatedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : null;
  const blockTitle = entry?.startAt ? findNodeTitle(def.flow as any[], entry.startAt) : null;
  const seeded = entry?.answers ? Object.keys(entry.answers).filter((k) => entry.answers![k] !== undefined && entry.answers![k] !== "").length : 0;
  return (
    <>
      <div className="rs-preview-bar" data-testid="preview-bar" ref={barRef}>
        <strong>{entry?.startAt ? "Preview block" : "Preview"}</strong>
        {entry?.startAt && <span data-testid="preview-block">{blockTitle || entry.startAt}</span>}
        <span>{def.meta.code} · v{def.meta.version}{entry?.revision != null ? ` · rev ${entry.revision}` : ""}</span>
        <span>{saved ? `saved ${saved}` : "unsaved draft"}</span>
        {seeded > 0 && <span data-testid="preview-seeded">{seeded} test value{seeded === 1 ? "" : "s"}</span>}
        <span className="rs-preview-live">live — follows your edits</span>
        <label className="rs-preview-view" data-testid="preview-respondent-view" title="Hide what respondents never see: hidden questions and the programmer's auto-punch notes">
          <input type="checkbox" checked={respondentView} onChange={(e) => setRespondentView(e.target.checked)} /> as a respondent
        </label>
      </div>
      {/* deliberately not keyed on the definition: the Studio pushes edits live
          and remounting on each one would restart the respondent every keystroke.
          It IS keyed on the entry point, so a new block preview starts over. */}
      <Runner
        key={`${entry?.startAt ?? ""}|${JSON.stringify(entry?.answers ?? null)}`}
        /* ASSESSMENTS (step 4A): "as a respondent" renders exactly what a respondent receives — the answer key
           stripped; the programmer's own copy still scores the preview's results page (badge-marked) */
        definition={respondentView ? respondentPreviewDef : def}
        previewScoringDef={def}
        mode="preview"
        startAt={entry?.startAt}
        seedAnswers={entry?.answers}
        urlParams={urlParams}
        listFillCounts={listFillCounts}
        quotaCounts={quotaCounts}
        respondentView={respondentView}
      />
    </>
  );
}

/** The title of a flow node by id, wherever it sits — for the preview bar. */
function findNodeTitle(nodes: any[], id: string): string | null {
  for (const n of nodes ?? []) {
    if (n?.id === id) return n.title ?? ""; // "" = found, untitled
    for (const kids of [n?.children, n?.otherwise, ...(n?.branches ?? []).map((b: any) => b.children)]) {
      if (!kids) continue;
      const t = findNodeTitle(kids, id);
      if (t !== null) return t;
    }
  }
  return null;
}

/** the stripped definition, memoised per definition object (the Studio pushes a new object on every edit) */
const stripped = new WeakMap<object, SurveyDefinition>();
function stripForRespondent(def: SurveyDefinition): SurveyDefinition {
  let out = stripped.get(def);
  if (!out) { out = respondentDefinition(def); stripped.set(def, out); }
  return out;
}
