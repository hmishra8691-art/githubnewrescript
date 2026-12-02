"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { api, useSession } from "@/lib/useSession";

/**
 * /repository — THE RESEARCH REPOSITORY (R10). One search across the findings, report text, story scenes and
 * curated quotes of every project the person can open. Each hit says where it comes from.
 */
interface Hit { kind: string; title: string; snippet: string; citation: string; project: { id: string; title: string }; source: { type: string; name: string; version: number | null; location: string | null }; base: number | null; evidence: string | null; date: string | null; href: string }
interface Payload { query: string; hits: Hit[]; total: number; facets: { kinds: Record<string, number>; projects: { id: string; title: string; count: number }[] }; searched: { documents: number; projects: number; method: string }; note: string | null; limits?: string[] }
const KIND: Record<string, string> = { finding: "Finding", report_text: "Report text", story: "Story", quote: "Quote" };

export default function RepositoryPage() {
  const { state, signOut } = useSession();
  const user = state.kind === "signed_in" ? state.user : null;
  const [q, setQ] = React.useState("");
  const [kind, setKind] = React.useState("");
  const [project, setProject] = React.useState("");
  const [data, setData] = React.useState<Payload | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const search = React.useCallback(async (query: string, k: string, p: string) => {
    if (!query.trim()) return;
    setBusy(true); setError(null);
    try {
      const r = await api<Payload>(`/api/repository?q=${encodeURIComponent(query)}${k ? `&kind=${k}` : ""}${p ? `&project=${p}` : ""}`);
      if (r.ok) setData(r.data); else setError(r.error || "The search could not be run.");
    } finally { setBusy(false); }
  }, []);
  if (!user) return null;
  return (
    <div className="acct-shell" data-testid="repository">
      <AccountHeader active="profile" user={user} onSignOut={signOut} />
      <h1 style={{ marginBottom: 4 }}>Research repository</h1>
      <p className="muted" style={{ maxWidth: 760 }}>Search the published findings, report text, story scenes and highlight-reel quotes of every project you can open. Use quotes for exact words, for example <code>&quot;too expensive&quot;</code>.</p>
      <form onSubmit={(e) => { e.preventDefault(); setKind(""); setProject(""); void search(q, "", ""); }} style={{ display: "flex", gap: 8, maxWidth: 760 }}>
        <input className="input" style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder="What do we know about…" aria-label="Search the repository" data-testid="repo-q" />
        <button className="btn primary" disabled={busy || !q.trim()} data-testid="repo-go">{busy ? "Searching…" : "Search"}</button>
      </form>
      {error && <p className="sd-warn" role="alert">{error}</p>}
      {data && (
        <div data-testid="repo-results" aria-live="polite">
          <p className="muted" data-testid="repo-summary">{data.total} result{data.total === 1 ? "" : "s"} in {data.searched.documents} document{data.searched.documents === 1 ? "" : "s"} from {data.searched.projects} project{data.searched.projects === 1 ? "" : "s"}. Searched by {data.searched.method}.</p>
          {(data.limits ?? []).map((l) => <p key={l} className="muted" data-testid="repo-limit">{l}</p>)}
          {data.note && <p data-testid="repo-note">{data.note}</p>}
          {(Object.keys(data.facets.kinds).length > 1 || data.facets.projects.length > 1 || kind || project) && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "8px 0" }} data-testid="repo-facets">
              <button type="button" className={`btn small ${!kind && !project ? "primary" : "ghost"}`} onClick={() => { setKind(""); setProject(""); void search(q, "", ""); }}>All</button>
              {Object.entries(data.facets.kinds).map(([k, n]) => <button key={k} type="button" className={`btn small ${kind === k ? "primary" : "ghost"}`} data-testid={`repo-kind-${k}`} onClick={() => { setKind(k); void search(q, k, project); }}>{KIND[k] ?? k} ({n})</button>)}
              {data.facets.projects.length > 1 && data.facets.projects.slice(0, 8).map((p) => <button key={p.id} type="button" className={`btn small ${project === p.id ? "primary" : "ghost"}`} onClick={() => { setProject(p.id); void search(q, kind, p.id); }}>{p.title} ({p.count})</button>)}
            </div>
          )}
          <ol style={{ listStyle: "none", padding: 0, display: "grid", gap: 10 }}>
            {data.hits.map((h, i) => (
              <li key={i} className="wt-card" data-testid="repo-hit" data-kind={h.kind}>
                <div><span className="chip">{KIND[h.kind] ?? h.kind}</span> <strong>{h.title}</strong>{h.evidence ? <span className="muted"> · {h.evidence.replace(/_/g, " ")}</span> : null}</div>
                <div>{h.kind === "quote" ? <q>{h.snippet}</q> : h.snippet}</div>
                <div className="muted" style={{ fontSize: 12.5 }} data-testid="repo-citation">{h.citation} · <a href={h.href}>Open project</a></div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
