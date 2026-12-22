"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { SecurityNav } from "@/components/security/SecurityNav";
import { SignInRulesEditor } from "@/components/security/SignInRulesEditor";
import { ApiKeysCard } from "@/components/settings/ApiKeysCard";
import { ruleLines, securityIssues, type SecurityArea, type SecurityOverview } from "@/lib/securityOverview";
import { api, useSession } from "@/lib/useSession";

/**
 * SIGN-IN & SESSIONS (§8).
 *
 * This screen exists because of the single-session rule. Someone whose laptop
 * died is told "already signed in elsewhere" at the login screen and has no
 * way to see what that means; here they can see the session, see that it has
 * gone quiet, and release it themselves. The one sentence at the top is doing
 * most of the work — the point is that nobody is ever permanently locked out,
 * and the timeout that guarantees it is stated in minutes rather than left as
 * a policy nobody reads.
 *
 * The numbers come from the response, not from a constant here. §7 makes them
 * configurable and a hardcoded "15 minutes" in the prose would start lying the
 * first time an operator changed the setting.
 */

interface SessionRow {
  sessionId: string;
  current: boolean;
  status: string;
  hint: string;
  device: string | null;
  loginAt: string | null;
  lastActivity: string | null;
  endedAt: string | null;
  endedReason: string | null;
  revocable: boolean;
}

interface SessionsPayload {
  userId: string;
  userCode: string;
  currentSessionId: string;
  policy: {
    idleAfterSeconds: number;
    staleAfterSeconds: number;
    absoluteLifetimeSeconds: number;
    singleSession: boolean;
  };
  sessions: SessionRow[];
}

const STATUS_WORDS: Record<string, string> = {
  active: "Active",
  idle: "Idle",
  expired: "Released",
  logged_out: "Signed out",
  revoked: "Revoked",
};

function whenLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "—" : new Date(ms).toLocaleString();
}

function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} minute${m === 1 ? "" : "s"}`;
}

function hours(seconds: number): string {
  const h = seconds / 3600;
  if (h < 1) return minutes(seconds);
  const rounded = Math.round(h * 10) / 10;
  return `${rounded} hour${rounded === 1 ? "" : "s"}`;
}

export default function SecurityPage() {
  const { state, signOut } = useSession({ redirectOnSignOut: true });
  const [data, setData] = React.useState<SessionsPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  /** which row's destructive button is armed — a second click confirms it */
  const [armed, setArmed] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const r = await api<SessionsPayload>("/api/sessions");
    if (!r.ok) {
      if (r.status !== 401 && r.status !== 403) setError(r.error);
      return;
    }
    setError(null);
    setData(r.data);
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  // a session list goes out of date on its own — someone else's heartbeat
  // stops, or an admin revokes a row — so it refreshes without being asked
  React.useEffect(() => {
    const id = setInterval(() => { void load(); }, 20000);
    return () => clearInterval(id);
  }, [load]);

  /*
   * An armed button disarms itself. Without this a "Confirm?" left over from
   * a stray click sits there for the rest of the visit, and the next click —
   * possibly aimed at a refreshed row in the same place — ends a session
   * nobody meant to touch.
   */
  React.useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(null), 5000);
    return () => clearTimeout(id);
  }, [armed]);

  const revoke = async (sessionId: string) => {
    setBusyId(sessionId);
    setNote(null);
    try {
      const r = await api<{ ok: true }>("/api/sessions", { method: "DELETE", json: { sessionId } });
      if (!r.ok) { setError(r.error); return; }
      setError(null);
      setNote("That session has been signed out.");
      setArmed(null);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const signOutHere = async () => {
    setBusyId("self");
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      /* the cookie may already be gone; the login screen is the right place either way */
    }
    window.location.href = "/login";
  };

  const user = state.kind === "signed_in" ? state.user : null;
  const policy = data?.policy;

  /*
   * THE SECTION'S NAVIGATION AND OVERVIEW (2026-12-22). The three plain links that stood here are now the cards at
   * the top of every Security page (components/security/SecurityNav). The same answer from the server fills the
   * two panels below them: what needs attention in the workspace, for someone who administers it, and the
   * sign-in rules that apply to the reader, for everyone. Someone who administers no workspace is shown nothing
   * about one.
   */
  const [overview, setOverview] = React.useState<SecurityOverview | null>(null);
  const issues = overview ? securityIssues(overview) : [];
  /* a workspace's administrator can set the workspace's rules here (2026-12-22); everyone else reads them */
  const [editingRules, setEditingRules] = React.useState(false);
  const refreshOverview = React.useCallback(async () => {
    const r = await api<SecurityOverview>("/api/security/overview");
    if (r.ok) setOverview(r.data);
    await load();
  }, [load]);
  const PAGE_OF: Record<SecurityArea, { href: string; label: string }> = {
    workspace: { href: "/security", label: "Here" }, log: { href: "/security/audit", label: "Open the log" },
    members: { href: "/security/members", label: "Open members" }, sso: { href: "/security/sso", label: "Open single sign-on" },
  };

  return (
    <div className="acct-shell">
      <AccountHeader active="security" user={user} onSignOut={signOut} />

      <SecurityNav active="workspace" onOverview={setOverview} />

      {overview && (
        <div className="sec-panels" data-testid="security-overview">
          {overview.workspace && (
            <section className="sec-panel" data-testid="security-issues" aria-label="What needs attention">
              <h2>{overview.workspace.name ? `${overview.workspace.name}: what needs attention` : "What needs attention"}</h2>
              {issues.length === 0
                ? <p className="muted" style={{ fontSize: 13.5, margin: 0 }} data-testid="security-issues-none">Nothing needs attention right now. This checks single sign-on, break-glass accounts, the workspace&apos;s administrators and what the security log has flagged in the last 7 days.</p>
                : issues.map((i, n) => (
                  <div key={n} className={`sec-issue tone-${i.tone}`} data-testid="security-issue" data-tone={i.tone}>
                    <span className="sec-card-dot" aria-hidden="true" />
                    <span className="grow">{i.text} <a href={PAGE_OF[i.area].href}>{PAGE_OF[i.area].label}</a></span>
                  </div>
                ))}
            </section>
          )}
          <section className="sec-panel" data-testid="security-rules" aria-label="Sign-in rules">
            <div className="row" style={{ alignItems: "baseline", gap: 8 }}>
              <h2 className="grow">{overview.workspace ? "Sign-in rules for this workspace" : "Sign-in rules for your account"}</h2>
              {overview.workspace && !editingRules && <button className="btn small" type="button" data-testid="rules-edit" onClick={() => setEditingRules(true)}>Edit rules</button>}
            </div>
            {editingRules && overview.workspace
              ? <SignInRulesEditor onSaved={() => void refreshOverview()} onClose={() => setEditingRules(false)} />
              : <>
                <dl className="sec-rules">
                  {ruleLines(overview.rules).map((l) => <React.Fragment key={l.label}><dt>{l.label}</dt><dd>{l.value}</dd></React.Fragment>)}
                </dl>
                <p className="muted" style={{ fontSize: 12.5, margin: "10px 0 0" }} data-testid="rules-who">
                  {overview.workspace
                    ? "You can make these stricter than the platform's for your workspace, never looser. Single sign-on is set on its own page."
                    : "These are set by your workspace's administrator, within what the platform allows."}
                </p>
              </>}
          </section>
        </div>
      )}

      {error && <div className="auth-note err">{error}</div>}
      {note && !error && <div className="auth-note ok">{note}</div>}

      <div className="row" style={{ margin: "6px 0 10px" }}>
        <strong className="grow">Sessions on this account</strong>
        <button className="btn small" onClick={() => void load()}>Refresh</button>
      </div>
      {policy && (
        /* the numbers themselves are in the rules panel above; what stays here is the one promise this list exists to keep */
        <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, maxWidth: 760, margin: "0 0 10px" }} data-testid="security-sessions-note">
          {policy.singleSession ? "One active session per account." : "You can be signed in on more than one device at a time."}{" "}
          If your browser closes unexpectedly you are never locked out: the session is released after {minutes(policy.staleAfterSeconds)} without activity, or you can release it yourself here.
        </p>
      )}

      {!data && !error && <p className="muted">Loading…</p>}

      {data && (
        <div className="table-wrap">
          <table className="grid" data-testid="security-sessions">
            <thead>
              <tr>
                <th>Session</th>
                <th>Status</th>
                <th>Device</th>
                <th>Login time</th>
                <th>Last activity</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.sessions.length === 0 && (
                <tr><td colSpan={6} className="muted">No sessions recorded.</td></tr>
              )}
              {data.sessions.map((s) => {
                const isArmed = armed === s.sessionId;
                return (
                  <tr key={s.sessionId} data-testid="security-row" data-session-id={s.sessionId}>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      {s.sessionId.slice(0, 8)}
                      {s.current && (
                        <>
                          {" "}
                          <span className="chip on" data-testid="security-current">This device</span>
                        </>
                      )}
                    </td>
                    <td>
                      <div>{STATUS_WORDS[s.status] ?? s.status}</div>
                      {s.hint && <div className="muted" style={{ fontSize: 12.5 }}>{s.hint}</div>}
                    </td>
                    <td>{s.device || "Unrecognised device"}</td>
                    <td>{whenLabel(s.loginAt)}</td>
                    <td>{whenLabel(s.lastActivity)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {s.current ? (
                        <button
                          className="btn small danger"
                          data-testid="security-signout"
                          disabled={busyId !== null}
                          onClick={() => (isArmed ? void signOutHere() : setArmed(s.sessionId))}
                        >
                          {isArmed ? "Confirm?" : "Sign out"}
                        </button>
                      ) : s.revocable ? (
                        <button
                          className="btn small danger"
                          data-testid="security-revoke"
                          disabled={busyId !== null}
                          onClick={() => (isArmed ? void revoke(s.sessionId) : setArmed(s.sessionId))}
                        >
                          {busyId === s.sessionId ? "Revoking…" : isArmed ? "Confirm?" : "Revoke"}
                        </button>
                      ) : (
                        <span className="muted" style={{ fontSize: 12.5 }}>
                          {s.endedReason ? `Ended (${s.endedReason})` : "Already ended"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {user && <ApiKeysCard />}
    </div>
  );
}
