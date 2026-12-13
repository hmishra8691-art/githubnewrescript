"use client";
import React from "react";
import { storyHtml, type AnalysisResult, type DashboardWidget, type ReportBlock, type ReportTheme, type DashboardBand, type DashboardHero, type StoryDefinition } from "@rescript/analytics";
import { storyPlayerHtml, type StoryReport } from "@rescript/analytics/story";
import { ReportView } from "@/components/analytics/ReportView";
import { downloadBlob } from "@/components/analytics/api";
import { ShareAsk } from "@/components/analytics/ShareAsk";
import { ShareReviews } from "@/components/analytics/ShareReviews";

/**
 * /share/<token> — THE READ-ONLY CLIENT VIEW (§19, §20, §21). Loads the
 * published snapshot through the public API and renders it with no builder,
 * no edit controls and no access to anything but that snapshot. Password and
 * sign-in gates are handled here; downloads appear only when the share
 * permits them.
 */

interface Payload {
  report: { name: string | null; title: string; subtitle?: string; story?: StoryDefinition | null; /** a published interactive story (Phase 4): the page is the player, nothing else */ storyDoc?: StoryReport | null; blocks?: ReportBlock[]; widgets?: DashboardWidget[] | null; crossFilter?: boolean; hero?: DashboardHero | null; bands?: DashboardBand[] | null; viewerSegments: string[]; branding: { showLogo?: boolean; footer?: string; header?: string } };
  theme: ReportTheme; results: Record<string, AnalysisResult>; version: number; publishedAt: string; mode: "snapshot"; dataset: { responses?: number; surveyVersion?: string; computedAt?: string } | null; permission: "viewer" | "download";
  /** §36 — allowed viewer filters and their frozen results (absent on versions published before 0014) */
  viewerFilters?: { id: string; name: string }[];
  filterResults?: Record<string, Record<string, AnalysisResult>> | null;
  /** R3 — the segment this viewer is restricted to by the link's viewer rules */
  scope?: string | null;
  /** R2 — the frozen drill-down, when the report has one */
  drill?: { label: string; values: { value: string | number; label: string }[]; results: Record<string, Record<string, AnalysisResult>> } | null;
}

export default function SharePage({ params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = React.use(paramsPromise);
  const [data, setData] = React.useState<Payload | null>(null);
  const [gate, setGate] = React.useState<{ status: string; message: string; reportName?: string } | null>(null);
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const load = React.useCallback(async (pw?: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/share/${params.token}`, { headers: pw ? { "x-share-password": pw } : {}, cache: "no-store" });
      const j = await r.json();
      if (!r.ok) { setGate({ status: j.status ?? String(r.status), message: j.error ?? "This report is not available.", reportName: j.reportName }); setData(null); return; }
      setGate(null); setData(j as Payload);
    } catch { setGate({ status: "error", message: "The report could not be loaded." }); } finally { setBusy(false); }
  }, [params.token]);
  React.useEffect(() => { void load(); }, [load]);

  const download = async (format: "pptx" | "xlsx") => {
    setBusy(true);
    try {
      const r = await fetch(`/api/share/${params.token}`, { method: "POST", headers: { "content-type": "application/json", ...(password ? { "x-share-password": password } : {}) }, body: JSON.stringify({ format }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.error ?? "Download not permitted."); return; }
      downloadBlob(await r.blob(), /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? `report.${format}`);
    } finally { setBusy(false); }
  };

  if (gate) {
    return (
      <div className="ax-share-page"><div className="ax-share-gate" data-testid="ax-share-gate" data-status={gate.status}>
        <div className="logo-mark" style={{ margin: "0 auto 10px" }}>R</div>
        {gate.reportName && <h2>{gate.reportName}</h2>}
        {gate.status === "password" ? (
          <form onSubmit={(e) => { e.preventDefault(); void load(password); }}>
            <p>{gate.message}</p>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoFocus data-testid="ax-share-password" />
            <button className="btn primary" disabled={busy} style={{ marginTop: 8 }}>Open report</button>
          </form>
        ) : gate.status === "sign_in" ? (
          <><p>{gate.message}</p><a className="btn primary" href={`/login?next=${encodeURIComponent(`/share/${params.token}`)}`}>Sign in</a></>
        ) : <p>{gate.message}</p>}
      </div></div>
    );
  }
  if (!data) return <div className="ax-share-page"><div className="muted" style={{ padding: 40, textAlign: "center" }}>Loading report…</div></div>;
  const rep = data.report;
  /*
   * A shared STORY (Phase 4): one page, the player, from the frozen document.
   * Sandboxed with scripts and modals only (print) and full screen allowed —
   * no storage, no network (the page's own policy forbids both), no parent access.
   */
  if (rep.storyDoc) {
    return (
      <div className="ax-share-page" data-testid="ax-share-view" data-kind="story" style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
        <iframe title={rep.title} sandbox="allow-scripts allow-modals" allowFullScreen srcDoc={storyPlayerHtml(rep.storyDoc)} data-testid="ax-share-story-page" style={{ width: "100%", flex: 1, border: 0, minHeight: 0 }} />
        <div className="ax-share-foot muted" style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
          <span>Read-only story · version {data.version} · Powered by Rescript Analytics</span>
          {data.permission === "download" && <button className="btn small" disabled={busy} onClick={() => download("pptx")} data-testid="ax-share-ppt">Download PowerPoint</button>}
        </div>
      </div>
    );
  }
  return (
    <div className="ax-share-page" data-testid="ax-share-view">
      {/* the story plays from the SAME frozen snapshot as the report beside it — no live data, no second source of numbers */}
      {playing && rep.story && (
        <div className="modal-back" onClick={() => setPlaying(false)} style={{ zIndex: 50 }}>
          <div style={{ width: "min(96vw, 1100px)", aspectRatio: "16 / 9", position: "relative" }} onClick={(e) => e.stopPropagation()}>
            <iframe title="Story" sandbox="allow-scripts" srcDoc={storyHtml(rep.story, { results: data.results, autoplay: true })} data-testid="ax-share-story-frame" style={{ width: "100%", height: "100%", border: 0, borderRadius: 10 }} />
            <button className="btn small" style={{ position: "absolute", top: 8, left: 8 }} onClick={() => setPlaying(false)}>✕ Close</button>
          </div>
        </div>)}
      <ShareAsk token={params.token} password={password || undefined} theme={data.theme} />
      <ReportView title={rep.title} subtitle={rep.subtitle} blocks={rep.widgets ? undefined : rep.blocks} widgets={rep.widgets ?? undefined} hero={rep.hero ?? undefined} bands={rep.bands ?? undefined} crossFilter={!!rep.crossFilter} results={data.results} theme={data.theme} mode="snapshot" version={data.version} publishedAt={data.publishedAt} branding={rep.branding} viewerSegments={rep.viewerSegments}
        /*
         * §36 — the filters this link is allowed to switch, and the answer
         * for each, both frozen at publish time. `showPages` because a
         * shared report is the deliverable: what is on this page is what
         * prints, and a client pressing Cmd-P is the most common way a
         * report becomes a PDF.
         */
        viewerFilters={data.viewerFilters ?? []} filterResults={data.filterResults ?? null} drill={data.drill ?? null} showPages
        toolbar={<>
          {data.scope && <span className="chip" data-testid="ax-share-scope" title="This link shows you only this part of the data">Showing: {data.scope}</span>}
          {data.dataset?.responses != null && <span className="muted" style={{ fontSize: 13 }}>{data.dataset.responses} responses</span>}
          {data.permission === "download" && <><button className="btn small" disabled={busy} onClick={() => download("pptx")} data-testid="ax-share-ppt">Download PPT</button><button className="btn small" disabled={busy} onClick={() => download("xlsx")} data-testid="ax-share-xlsx">Download Excel</button></>}
          {/*
            * §43 — a shared DASHBOARD has no deck or workbook to download, so
            * printing is the only way to take it away. It is offered whatever
            * the share's permission: printing what you can already see on the
            * page is not a download permission, it is a browser.
            */}
          {rep.story?.scenes?.length ? <button className="btn small" onClick={() => setPlaying(true)} data-testid="ax-share-story">▶ Play story</button> : null}
          {rep.widgets && <button className="btn small" onClick={() => window.print()} data-testid="ax-share-print"
            title="Opens your browser's print dialog — choose “Save as PDF” there.">Print / PDF</button>}
        </>} />
      <ShareReviews token={params.token} password={password || undefined} />
      <div className="ax-share-foot muted">Read-only view of a published report snapshot · Powered by Rescript Analytics</div>
    </div>
  );
}
