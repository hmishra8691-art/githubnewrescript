"use client";
import React from "react";
import { api } from "@/lib/useSession";

/**
 * A WORKSPACE INVITATION (2026-12-14; migration 0129): the page the mailed link opens.
 *
 * It says which workspace invited which address, and then depends on who is looking:
 *   not signed in, the address has no account   ->  "Create your account" (sign-up, with the link's token)
 *   not signed in, the address has an account   ->  "Sign in to accept", then back here
 *   signed in                                   ->  "Join", after being told what moving the account means
 *
 * The token stays in the address only as long as this page is open; accepting is a POST with it in the body.
 */
interface Invite { workspace: string; email: string; asAdmin: boolean; expiresAt: string; hasAccount: boolean }

export default function JoinPage() {
  const [token, setToken] = React.useState<string | null>(null);
  const [invite, setInvite] = React.useState<Invite | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [me, setMe] = React.useState<{ email: string } | null | "unknown">("unknown");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let t = "";
    try { t = new URLSearchParams(window.location.search).get("token") ?? ""; } catch { /* nothing to read */ }
    if (t.length < 20) { setProblem("This link is incomplete. Open the link from the invitation e-mail again."); return; }
    setToken(t);
    void (async () => {
      const [inv, who] = await Promise.all([
        api<Invite>(`/api/auth/workspace-invite?token=${encodeURIComponent(t)}`),
        fetch("/api/auth/me", { cache: "no-store" }).then(async (r) => (r.ok ? ((await r.json()) as { email?: string }) : null)).catch(() => null),
      ]);
      if (!inv.ok) setProblem(inv.error); else setInvite(inv.data);
      setMe(who?.email ? { email: String(who.email).toLowerCase() } : null);
    })();
  }, []);

  const accept = async () => {
    if (!token || busy) return;
    setBusy(true); setError(null);
    const r = await api<{ message: string }>("/api/workspace/join", { method: "POST", json: { token } });
    setBusy(false);
    if (r.ok) setDone(r.data.message); else setError(r.error);
  };

  const here = token ? `/join?token=${encodeURIComponent(token)}` : "/join";
  const signedIn = me !== "unknown" && me !== null ? me : null;
  const sameAddress = !!signedIn && !!invite && signedIn.email === invite.email;

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
        <h1 className="auth-title">Workspace invitation</h1>

        {problem && <div className="auth-note err" data-testid="join-problem">{problem}</div>}
        {done && (
          <>
            <div className="auth-note ok" data-testid="join-done">{done}</div>
            <div className="auth-actions"><button className="btn primary" type="button" data-testid="join-continue" onClick={() => { window.location.href = "/"; }}>Continue to my projects</button></div>
          </>
        )}

        {invite && !done && (
          <>
            <p className="auth-sub" data-testid="join-what">
              You have been invited to join <strong>{invite.workspace}</strong>&apos;s workspace{invite.asAdmin ? " as a workspace administrator" : ""}. The invitation is for <strong>{invite.email}</strong>.
            </p>
            {error && <div className="auth-note err" data-testid="join-error">{error}</div>}

            {me === "unknown" && <p className="muted">Checking…</p>}

            {me === null && (invite.hasAccount ? (
              <>
                <p className="muted" style={{ fontSize: 14 }}>There is already a ResLens account for that address. Sign in with it to accept.</p>
                <div className="auth-actions"><a className="btn primary" data-testid="join-sign-in" href={`/login?next=${encodeURIComponent(here)}`}>Sign in to accept</a></div>
              </>
            ) : (
              <>
                <p className="muted" style={{ fontSize: 14 }}>Create your ResLens account to accept. It takes a minute.</p>
                <div className="auth-actions"><a className="btn primary" data-testid="join-create" href={`/signup?join=${encodeURIComponent(token ?? "")}`}>Create your account</a></div>
              </>
            ))}

            {signedIn && !sameAddress && (
              <div className="auth-note err" data-testid="join-other-account">
                You are signed in as {signedIn.email}, and this invitation is for {invite.email}. Sign out, then open the link again and sign in with that address.
              </div>
            )}

            {signedIn && sameAddress && (
              <>
                <div className="auth-note info" data-testid="join-moves">
                  Joining moves your account into {invite.workspace}&apos;s workspace. You will see that workspace&apos;s projects, and no longer the workspace you are in now.
                  Projects shared with you one by one stay shared. If you own projects where you are now, the move is refused and nothing changes.
                </div>
                <div className="auth-actions">
                  <button className="btn primary" type="button" data-testid="join-accept" disabled={busy} onClick={() => void accept()}>{busy ? "Joining…" : `Join ${invite.workspace}`}</button>
                  <a className="btn" href="/">Not now</a>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
