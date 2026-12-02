"use client";
import React from "react";
import type { AnalysisResult, ChartData, ChartType, ReportTheme, ResultTable } from "@rescript/analytics";
import { Chart, ResultTableView } from "./charts/Chart";

/**
 * ASK THE DASHBOARD (R8), on a shared report. The viewer types a question; the server finds the analysis in the
 * published snapshot that answers it and sends back a sentence, the table, the chart data, the base and the test.
 * Nothing is computed for the question, so what it cannot find it says it cannot find.
 */
interface Answer {
  status: "answered" | "not_in_report" | "empty_question"; answer: string; title?: string; scope?: string | null;
  base?: { n: number; label: string }; table?: ResultTable; chart?: ChartData; chartType?: string;
  tests?: { name: string; p: number | null; sentence: string }[]; notes: string[]; others: string[]; covers?: string[];
}

export function ShareAsk({ token, password, theme }: { token: string; password?: string; theme: ReportTheme }) {
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [a, setA] = React.useState<Answer | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch(`/api/share/${token}/ask`, { method: "POST", headers: { "content-type": "application/json", ...(password ? { "x-share-password": password } : {}) }, body: JSON.stringify({ question }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setA(null); setErr(j.error ?? "The question could not be answered."); return; }
      setA(j as Answer);
    } catch { setErr("The question could not be sent. Check your connection and try again."); } finally { setBusy(false); }
  };
  const result = a?.status === "answered" && (a.table || a.chart) ? ({ kind: "crosstab", name: a.title ?? "", base: { total: a.base?.n ?? 0, filtered: a.base?.n ?? 0, n: a.base?.n ?? 0, weightedN: a.base?.n ?? 0, label: a.base?.label ?? "" }, tables: a.table ? [a.table] : [], chart: a.chart ?? {}, tests: [], insights: [], warnings: [], recommendedCharts: [], computedAt: "", definitionHash: "", variablesUsed: [] } as unknown as AnalysisResult) : null;
  const drawable = !!result && !!(result.chart.series?.length || result.chart.kpis?.length);
  return (
    <section className="ax-share-ask no-print" data-testid="ax-share-ask" aria-label="Ask about this report">
      <form onSubmit={(e) => { e.preventDefault(); void ask(q); }} style={{ display: "flex", gap: 8 }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} maxLength={400} placeholder="Ask about this report, for example “satisfaction by region”" aria-label="Ask about this report" data-testid="ax-share-ask-input" style={{ flex: 1 }} />
        <button className="btn primary" disabled={busy || !q.trim()} data-testid="ax-share-ask-go">{busy ? "Looking…" : "Ask"}</button>
      </form>
      {err && <p className="sd-warn" role="alert" data-testid="ax-share-ask-error">{err}</p>}
      {a && (
        <div className="ax-share-answer" data-testid="ax-share-answer" data-status={a.status} aria-live="polite">
          <p data-testid="ax-share-answer-text">{a.answer}</p>
          {a.status === "answered" && result && (
            <>
              {drawable && <Chart result={result} spec={{ type: (a.chartType as ChartType) ?? (result.chart.kpis?.length ? "kpi_card" : "bar"), options: {} }} theme={theme} height={300} />}
              {a.table && <ResultTableView table={a.table} dense maxRows={20} />}
              <ul className="muted" data-testid="ax-share-answer-facts" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                <li>Base: n = {a.base?.n}{a.scope ? ` · ${a.scope}` : a.base?.label ? ` · ${a.base.label}` : ""}</li>
                {(a.tests ?? []).map((t, i) => <li key={i}>{t.sentence}</li>)}
                {!(a.tests ?? []).length && <li>No statistical test is attached to this analysis.</li>}
                {a.notes.map((n, i) => <li key={`n${i}`}>{n}</li>)}
              </ul>
              {a.others.length > 0 && <p className="muted">Also close: {a.others.map((o, i) => <button key={o} type="button" className="btn small ghost" style={{ marginLeft: i ? 6 : 4 }} onClick={() => { setQ(o); void ask(o); }}>{o}</button>)}</p>}
            </>
          )}
          {a.status === "not_in_report" && (a.covers ?? []).length > 0 && (
            <p>{(a.covers ?? []).slice(0, 8).map((c) => <button key={c} type="button" className="btn small ghost" style={{ marginRight: 6, marginBottom: 6 }} onClick={() => { setQ(c); void ask(c); }}>{c}</button>)}</p>
          )}
          <p className="muted" style={{ fontSize: 12 }}>Answered from the published report. It cannot run new analyses.</p>
        </div>
      )}
    </section>
  );
}
