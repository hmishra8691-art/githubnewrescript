"use client";
import React from "react";

/**
 * SIGN IN WITH SINGLE SIGN-ON (2026-12-14; patch 2).
 *
 * One field: the work e-mail address. The server answers whether that address's domain signs in through an
 * organisation's identity provider; if it does, the browser goes there, and comes back signed in. If it does not,
 * the answer is the same whatever the reason, and the person is pointed at the password form.
 *
 * The e-mail-first sign-in page that folds this into the main form arrives with patch 3.
 */
export default function SsoSignInPage() {
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [next, setNext] = React.useState("/");

  React.useEffect(() => {
    const target = new URLSearchParams(window.location.search).get("next");
    if (target && target.startsWith("/") && !target.startsWith("//")) setNext(target);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setMessage(null);
    try {
      const r = await fetch("/api/auth/sso/start", { method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify({ email: email.trim(), next }) });
      const data = (await r.json().catch(() => ({}))) as { sso?: boolean; url?: string };
      if (data.sso && typeof data.url === "string" && /^https:\/\//.test(data.url)) { window.location.href = data.url; return; }
      setMessage("Single sign-on is not set up for that address. Sign in with your password instead.");
    } catch {
      setMessage("That did not go through. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
        <h1 className="auth-title">Single sign-on</h1>
        <p className="auth-sub">Enter your work e-mail address. If your organisation uses single sign-on with ResLens, you will be sent to its sign-in page.</p>

        {message && <div className="auth-note err" data-testid="sso-message">{message}</div>}

        <form onSubmit={submit} noValidate>
          <div className="auth-field">
            <label htmlFor="sso-email">Work e-mail address</label>
            <input id="sso-email" className="input" type="email" autoComplete="username" autoFocus required data-testid="sso-email"
              value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="auth-actions">
            <button type="submit" className="btn primary" data-testid="sso-continue" disabled={busy || !email.trim()}>{busy ? "Checking…" : "Continue"}</button>
          </div>
        </form>

        <div className="auth-alt">
          <a href={`/login${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>Sign in with a password</a>
        </div>
      </div>
    </div>
  );
}
