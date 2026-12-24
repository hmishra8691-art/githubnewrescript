"use client";
import { useUrlParam } from "@/components/studio/usePlace";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { SecurityNav } from "@/components/security/SecurityNav";
import { api, useSession } from "@/lib/useSession";

/**
 * THE WORKSPACE SECURITY LOG (2026-12-13).
 *
 * For the person a customer's security team sends: who signed in and who was refused, who was given access and
 * who lost it, what was exported or removed, and which protections were changed. It opens on those events only;
 * "Everything recorded" adds the editing history. The rows are the same audit rows a project's Activity tab shows,
 * for the whole workspace.
 *
 * Read by a workspace administrator (their own workspace) or a platform administrator. Nothing here can be edited:
 * the table is append-only in the database, and "Check the log" asks the database to recompute every row's seal.
 */

interface LogEvent {
  id: number;
  at: string;
  action: string;
  text: string;
  category: string;
  severity: string;
  actorName: string | null;
  actorCode: string | null;
  projectCode: string | null;
  projectTitle: string | null;
  device: string | null;
  country: string | null;
  seq: number | null;
}

interface LogPayload {
  scope: { workspaceId: string | null; workspaceName: string | null; via: string };
  events: LogEvent[];
  nextBefore: number | null;
}

const CATEGORY_WORDS: Record<string, string> = {
  identity: "Sign-in and account",
  session: "Sessions and administration",
  access: "Access and sharing",
  editing: "Editing",
  survey: "Survey",
  data: "Data",
  collaboration: "Notes",
};

function when(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "—" : new Date(ms).toLocaleString();
}

export default function SecurityLogPage() {
  const { state, signOut } = useSession({ redirectOnSignOut: true });
  const [view, setView] = useUrlParam("view", ["security", "all"] as const, "security");
  const [category, setCategory] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [data, setData] = React.useState<LogPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [check, setCheck] = React.useState<{ ok: boolean; text: string } | null>(null);

  const queryString = React.useCallback((extra?: Record<string, string>) => {
    const p = new URLSearchParams({ view });
    if (category) p.set("category", category);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v);
    return p.toString();
  }, [view, category, from, to]);

  const load = React.useCallback(async (before?: number) => {
    setBusy(true);
    try {
      const r = await api<LogPayload>(`/api/security/audit?${queryString(before ? { before: String(before) } : undefined)}`);
      if (!r.ok) {
        if (r.status === 403 || r.status === 503) { setRefused(r.error); setData(null); return; }
        if (r.status !== 401) setError(r.error);
        return;
      }
      setError(null); setRefused(null);
      setData((prev) => (before && prev ? { ...r.data, events: [...prev.events, ...r.data.events] } : r.data));
    } finally {
      setBusy(false);
    }
  }, [queryString]);

  React.useEffect(() => { setCheck(null); void load(); }, [load]);

  const verify = async () => {
    setBusy(true);
    try {
      const r = await api<{ ok: boolean; text: string }>("/api/security/audit?verify=1");
      if (!r.ok) { setError(r.error); return; }
      setError(null);
      setCheck({ ok: r.data.ok, text: r.data.text });
    } finally {
      setBusy(false);
    }
  };

  const user = state.kind === "signed_in" ? state.user : null;

  return (
    <div className="acct-shell">
      <AccountHeader active="security" user={user} onSignOut={signOut} />
      <SecurityNav active="log" />

      <div className="row" style={{ margin: "6px 0 4px", alignItems: "baseline" }}>
        <strong className="grow" data-testid="seclog-title">
          Security log{data?.scope.workspaceName ? ` — ${data.scope.workspaceName}` : data && !data.scope.workspaceId ? " — events that belong to no workspace" : ""}
        </strong>
      </div>
      <p className="muted" style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 760, marginTop: 0 }}>
        Sign-ins and refused sign-ins, changes to who may see what, exports and deletions, and changes to security
        settings across this workspace. Rows cannot be edited or removed from here or from the application.
      </p>

      {refused && <div className="auth-note err" data-testid="seclog-refused">{refused}</div>}
      {error && <div className="auth-note err">{error}</div>}
      {check && <div className={check.ok ? "auth-note ok" : "auth-note err"} data-testid="seclog-check">{check.text}</div>}

      {!refused && (
        <>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", margin: "8px 0 10px", alignItems: "end" }}>
            <label style={{ fontSize: 13 }}>
              Show
              <select className="select" data-testid="seclog-view" value={view} onChange={(e) => setView(e.target.value as "security" | "all")} style={{ width: "auto", display: "block" }}>
                <option value="security">Security events</option>
                <option value="all">Everything recorded</option>
              </select>
            </label>
            <label style={{ fontSize: 13 }}>
              Kind
              <select className="select" data-testid="seclog-category" value={category} onChange={(e) => setCategory(e.target.value)} style={{ width: "auto", display: "block" }}>
                <option value="">All kinds</option>
                {Object.entries(CATEGORY_WORDS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 13 }}>
              From
              <input className="input" type="date" data-testid="seclog-from" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: "auto", display: "block" }} />
            </label>
            <label style={{ fontSize: 13 }}>
              To
              <input className="input" type="date" data-testid="seclog-to" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: "auto", display: "block" }} />
            </label>
            <span className="grow" />
            <button className="btn small" disabled={busy} onClick={() => void load()}>Refresh</button>
            <button className="btn small" disabled={busy} data-testid="seclog-verify" onClick={() => void verify()}
              title="Recomputes the seal of every row in this workspace's log and checks that each row follows the one before">
              Check the log
            </button>
            <a className="btn small" data-testid="seclog-export" href={`/api/security/audit?${queryString({ format: "csv" })}`}
              title="Downloads the rows that match these filters (up to 10,000). The download is recorded in this log.">
              Export CSV
            </a>
          </div>

          {!data && !error && <p className="muted">Loading…</p>}

          {data && (
            <div className="table-wrap">
              <table className="grid" data-testid="seclog-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>What happened</th>
                    <th>Who</th>
                    <th title="The browser and system the request came from, and the country the hosting platform reported for it. Recorded from 13 December 2026; older rows show a device only for sign-ins.">From</th>
                    <th>Project</th>
                    <th>Kind</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.length === 0 && (
                    <tr><td colSpan={6} className="muted">Nothing recorded matches these filters.</td></tr>
                  )}
                  {data.events.map((e) => (
                    <tr key={e.id} data-testid="seclog-row" data-action={e.action}>
                      <td style={{ whiteSpace: "nowrap" }}>{when(e.at)}</td>
                      <td>
                        {e.text}
                        {e.severity === "attention" && (
                          <>
                            {" "}
                            <span className="chip warn" title="Worth a look: a refused or unusual sign-in, a protection changed, or something removed for good">Review</span>
                          </>
                        )}
                      </td>
                      <td>
                        {e.actorName || <span className="muted">—</span>}
                        {e.actorCode && <div className="mono muted" style={{ fontSize: 12.5 }}>{e.actorCode}</div>}
                      </td>
                      <td data-testid="seclog-from">
                        {e.device || <span className="muted">—</span>}
                        {e.country && <div className="mono muted" style={{ fontSize: 12.5 }}>{e.country}</div>}
                      </td>
                      <td>
                        {e.projectTitle || <span className="muted">—</span>}
                        {e.projectCode && <div className="mono muted" style={{ fontSize: 12.5 }}>{e.projectCode}</div>}
                      </td>
                      <td>{CATEGORY_WORDS[e.category] ?? e.category}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data?.nextBefore && (
            <div style={{ margin: "10px 0" }}>
              <button className="btn small" disabled={busy} data-testid="seclog-more" onClick={() => void load(data.nextBefore!)}>Show older</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
