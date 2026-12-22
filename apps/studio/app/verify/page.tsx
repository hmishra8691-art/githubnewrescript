"use client";
import React from "react";

/**
 * CONFIRMING A NEW ACCOUNT'S E-MAIL ADDRESS (2026-12-22; migration 0133): the page the mailed link opens.
 *
 * The link is not followed automatically. Mail scanners and link previews open every address in a message, and a
 * link that did its work on a GET would be "used" by a machine before the person saw it. So the page shows one
 * button, and the confirmation is a POST with the token in its body. It signs nobody in: the person then signs in
 * with their password.
 */
export default function VerifyPage() {
  const [token, setToken] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let t = "";
    try { t = new URLSearchParams(window.location.search).get("token") ?? ""; } catch { /* nothing to read */ }
    if (t.length < 20) setError("This link is incomplete. Open the link from the e-mail again.");
    else setToken(t);
  }, []);

  const confirm = async () => {
    if (!token || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/auth/verify", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
      const d = (await r.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (r.ok && d.ok) { setDone(d.message ?? "Your e-mail address is confirmed."); window.history.replaceState(null, "", window.location.pathname); }
      else setError(d.error ?? "That did not go through. Try again in a moment.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
        <h1 className="auth-title">Confirm your e-mail address</h1>
        {error && <div className="auth-note err" data-testid="verify-error">{error}</div>}
        {done ? (
          <>
            <div className="auth-note ok" data-testid="verify-done">{done}</div>
            <div className="auth-actions"><a className="btn primary" href="/login" data-testid="verify-sign-in">Sign in</a></div>
          </>
        ) : token ? (
          <>
            <p className="auth-sub">Press the button to confirm that this address is yours. Then sign in with the password you chose.</p>
            <div className="auth-actions"><button type="button" className="btn primary" data-testid="verify-confirm" disabled={busy} onClick={() => void confirm()}>{busy ? "Confirming…" : "Confirm my address"}</button></div>
          </>
        ) : null}
        <div className="auth-alt"><a href="/login">Back to sign in</a></div>
      </div>
    </div>
  );
}
