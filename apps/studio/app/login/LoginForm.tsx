"use client";
import React from "react";
import { isSsoOutcomeCode, personMessage } from "@/lib/sso/messages";
import { UNVERIFIED_HINT } from "@/lib/signup/verification";
import { looksLikeEmail, probeFor, signInView, submitStep, type SsoProbe } from "@/lib/sso/signInStep";

/**
 * SIGN IN.
 *
 * The interesting screen here is not the happy path, it is the 409: the
 * account is already signed in somewhere else and the server refuses to
 * silently steal that session. Someone who hits it has typed the right
 * password and is still not in, so the screen has to answer three questions
 * without being asked — where is the other session, is it still being used,
 * and what do I do now.
 *
 * E-MAIL FIRST (2026-12-14, single sign-on patch 3). Once an e-mail address is in the first box the page asks the
 * server where that address signs in. If its organisation uses single sign-on, a "Continue with single sign-on"
 * button appears; if the organisation has switched passwords off, the password box goes away and the main button
 * goes to the organisation's sign-in page. An address and Enter, with no password, is enough. Someone who types a
 * password first is never held up by the question: the password is sent, and the server says if it is not allowed.
 */

/** Why we are looking at this screen, when we arrived from somewhere else. */
const REASONS: Record<string, string> = {
  session_expired: "Your session expired after a period of inactivity. Please sign in again.",
  session_revoked: "An administrator ended your session.",
  session_logged_out: "You have been signed out.",
  account_disabled: "This account has been disabled.",
  /*
   * §12's other side. Somebody who signed in on a laptop and came back to a
   * desktop needs to be told what actually happened — being shown "your
   * session expired after a period of inactivity" when they were using it
   * thirty seconds ago reads as a bug and generates a support ticket.
   */
  session_taken_over: "You signed in on another device, so this session was ended. Sign in again to continue here.",
};

interface ExistingSession {
  device?: string | null;
  since?: string | null;
  lastActive?: string | null;
  status?: string | null;
}

interface Conflict {
  message: string;
  existing: ExistingSession;
  releasedAfterSeconds: number;
  /**
   * Whether this screen may offer to end the other session. The server always
   * sends it today (§12 requires a way through), but it is read defensively so
   * that a future policy which genuinely forbids takeover shows the wait-it-out
   * advice instead of a button that would be refused.
   */
  canConfirmTakeover?: boolean;
}

/**
 * Times are shown as a clock reading, because the whole point is "is that
 * other session live right now" — the full ISO stamp answers a question
 * nobody asked. A stamp from another day gets its date back, otherwise
 * "10:01" would quietly mean yesterday.
 */
function whenLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? time : `${d.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

function minutesLabel(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} minute${m === 1 ? "" : "s"}`;
}

const STATUS_WORDS: Record<string, string> = {
  active: "in use right now",
  idle: "signed in but quiet",
  expired: "already released",
};

export default function LoginForm() {
  const [identifier, setIdentifier] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [conflict, setConflict] = React.useState<Conflict | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [retryIn, setRetryIn] = React.useState(0);
  const [next, setNext] = React.useState("/");
  /* two-step sign-in (P1-07): the server asks for a code, or to set an app up first */
  const [mfa, setMfa] = React.useState<null | { kind: "challenge" } | { kind: "enrol"; secret: string; qrSvg: string; otpauthUrl: string; ticket: string }>(null);
  const [mfaCode, setMfaCode] = React.useState("");
  const [useRecovery, setUseRecovery] = React.useState(false);
  const [recoveryCode, setRecoveryCode] = React.useState("");
  const [mfaPass, setMfaPass] = React.useState<string | null>(null);
  /** shown once after setting the app up; the page waits until they are saved */
  const [recoveryCodes, setRecoveryCodes] = React.useState<string[] | null>(null);
  /* single sign-on: what the server said about the address in the box, and a break-glass account asking for the password box */
  const [probe, setProbe] = React.useState<SsoProbe | null>(null);
  const [passwordInstead, setPasswordInstead] = React.useState(false);
  /*
   * "Just created your account?" (0133). Offered under every refused password for an e-mail address, because the
   * server deliberately does not say whether the account is waiting to be confirmed (see the sign-in route).
   */
  const [unverified, setUnverified] = React.useState(false);
  const [resent, setResent] = React.useState<string | null>(null);
  const asked = React.useRef<string>("");

  /** Ask where an address signs in. Any failure means "no single sign-on": the password form is always a safe answer. */
  const ask = React.useCallback(async (raw: string): Promise<SsoProbe | null> => {
    const email = raw.trim().toLowerCase();
    if (!looksLikeEmail(email)) return null;
    let answer: SsoProbe = { email, sso: false, required: false };
    try {
      const r = await fetch("/api/auth/sso/start", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, probe: true }) });
      const d = (await r.json().catch(() => ({}))) as { sso?: boolean; required?: boolean };
      answer = { email, sso: d.sso === true, required: d.sso === true && d.required === true };
    } catch { /* treated as no single sign-on */ }
    setProbe(answer);
    return answer;
  }, []);

  /** Leave for the organisation's sign-in page. Comes back only when that could not be started. */
  const goSso = async () => {
    try {
      const r = await fetch("/api/auth/sso/start", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: identifier.trim(), next }) });
      const d = (await r.json().catch(() => ({}))) as { sso?: boolean; url?: string };
      if (d.sso && typeof d.url === "string" && /^https:\/\//.test(d.url)) { window.location.href = d.url; return true; }
      setError("Your organisation's sign-in page could not be reached just now. Try again in a moment.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    }
    return false;
  };

  /*
   * The query string is read from `window.location` in an effect rather than
   * with `useSearchParams`, which would opt this page out of static rendering
   * and force a Suspense boundary for no gain: nothing here needs the value
   * before the first paint.
   */
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reason = params.get("reason");
    if (reason && REASONS[reason]) setNotice(REASONS[reason]);
    /* sent back from single sign-on with a short code (never a sentence in the address) */
    const sso = params.get("sso");
    if (isSsoOutcomeCode(sso)) setError(personMessage(sso));
    const target = params.get("next");
    // only same-origin paths, and "//evil.example" is a URL, not a path
    if (target && target.startsWith("/") && !target.startsWith("//")) setNext(target);
  }, []);

  // the throttle countdown; one timer per remaining second keeps it honest
  // even if the tab was backgrounded and coalesced the ticks
  React.useEffect(() => {
    if (retryIn <= 0) return;
    const id = window.setTimeout(() => setRetryIn((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [retryIn]);

  /**
   * `force` is the person saying "yes, end my other session".
   *
   * It only ever reaches here from a button the user pressed after being shown
   * which device and since when — never from a retry, and never by default.
   * That is the difference between §12's "the new session must work" and the
   * original requirement's "do not SILENTLY invalidate the first session":
   * this is not silent, it is asked.
   */
  const submit = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (busy || retryIn > 0) return;
    setBusy(true);
    setError(null);
    setConflict(null);
    setNotice(null);
    setUnverified(false);
    let leaving = false;
    try {
      /* e-mail first: an address with no password is asked about, and goes to single sign-on where there is one */
      if (!force && !mfa) {
        let step = submitStep(identifier, password, probe, passwordInstead);
        if (step === "ask") step = submitStep(identifier, password, await ask(identifier), passwordInstead);
        if (step === "sso") { leaving = await goSso(); return; }
      }
      /*
       * Deliberately a bare `fetch` rather than the `api()` helper: a 429
       * carries its wait in the `retry-after` HEADER and the helper hands back
       * only the parsed body, so the countdown would have to be guessed from
       * the prose of the message.
       */
      const res = await fetch("/api/auth/login", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          identifier, password, force,
          ...(mfaPass ? { mfaPass } : mfa?.kind === "enrol" ? { mfaTicket: mfa.ticket, mfaCode } : mfa?.kind === "challenge" ? (useRecovery ? { recoveryCode } : { mfaCode }) : {}),
        }),
      });
      const data = await res.json().catch(() => ({} as any));

      if (res.ok && Array.isArray(data?.recoveryCodes) && data.recoveryCodes.length) {
        setRecoveryCodes(data.recoveryCodes);
        return;
      }
      /* codes handed out on an earlier attempt that then met a session conflict: still show them before leaving */
      if (res.ok && recoveryCodes) return;
      if (res.ok) {
        // a full navigation, not a router push — the session cookie was just
        // set and the middleware has to run again to see it
        leaving = true;
        window.location.href = next;
        return;
      }

      if (res.status === 401 && (data?.mfa === "challenge" || data?.mfa === "enrol")) {
        if (data.mfa === "enrol" && data.ticket) setMfa({ kind: "enrol", secret: String(data.secret ?? ""), qrSvg: String(data.qrSvg ?? ""), otpauthUrl: String(data.otpauthUrl ?? ""), ticket: String(data.ticket) });
        else if (data.mfa === "challenge" && mfa?.kind !== "challenge") setMfa({ kind: "challenge" });
        setMfaCode(""); setRecoveryCode("");
        /* the first answer is the question, not a failure: say it as an instruction */
        if (data.code === "mfa_required" || data.code === "mfa_enrolment_required") setNotice(data.error); else setError(data?.error ?? "That code did not work.");
        return;
      }

      if (res.status === 409 && data?.code === "session_conflict") {
        if (typeof data.mfaPass === "string") setMfaPass(data.mfaPass);
        if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length) setRecoveryCodes(data.recoveryCodes);
        setConflict({
          message: data?.error ?? "This account is already logged in elsewhere.",
          existing: (data?.existingSession ?? {}) as ExistingSession,
          releasedAfterSeconds: Number(data?.releasedAfterSeconds ?? 0),
          canConfirmTakeover: data?.canConfirmTakeover !== false,
        });
        return;
      }

      if (res.status === 429) {
        const header = Number(res.headers.get("retry-after"));
        setError(data?.error ?? "Too many sign-in attempts. Please try again later.");
        if (Number.isFinite(header) && header > 0) setRetryIn(Math.ceil(header));
        return;
      }

      if (res.status === 401 && !data?.mfa && !data?.code && looksLikeEmail(identifier) && password) { setUnverified(true); setResent(null); }
      /* the organisation switched passwords off, and this page had not asked yet (a password typed or filled in first) */
      if (res.status === 403 && data?.code === "sso_required" && looksLikeEmail(identifier)) {
        setProbe({ email: identifier.trim().toLowerCase(), sso: true, required: true });
        setPasswordInstead(false);
        setPassword("");
      }
      setError(data?.error ?? `Sign-in failed (${res.status}).`);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      // on success the page is already leaving; re-enabling the button would
      // only flash it back to life mid-navigation
      if (!leaving) setBusy(false);
    }
  };

  const since = whenLabel(conflict?.existing.since);
  const lastActive = whenLabel(conflict?.existing.lastActive);
  const statusWord = conflict?.existing.status ? STATUS_WORDS[conflict.existing.status] : null;
  const view = signInView(identifier, probe, passwordInstead);
  const ssoDomain = probeFor(identifier, probe)?.email.split("@")[1] ?? "";

  return (
    <div className="auth-shell split">
      {/*
        * WHAT THIS PRODUCT IS (2026-11-15). The sign-in page called it a "survey programming platform", which is one
        * stage of what it does. It is a research workspace: the same study is designed, programmed, fielded, cleaned,
        * analysed and reported here, with AI assisting at each stage.
        */}
      <aside className="auth-pitch" data-testid="login-positioning" aria-label="About this product">
        <div className="auth-pitch-eyebrow">ResLens.ai · Rescript Studio</div>
        <h2 className="auth-pitch-title">The AI-assisted research workspace</h2>
        <p className="auth-pitch-sub">
          Take a study from the first brief to the final report in one place. Design and program the questionnaire, manage
          fieldwork, clean the data, analyse it and publish the findings, with AI assisting at every step and your team in
          control of each decision.
        </p>
        <ol className="auth-pitch-stages" data-testid="login-stages">
          {[
            ["Design", "Turn a brief into a questionnaire and a study plan"],
            ["Program", "Logic, quotas, conjoint, MaxDiff and translations"],
            ["Collect", "Publish, distribute and monitor fieldwork live"],
            ["Clean", "Quality checks for speeders, straight-liners and duplicates"],
            ["Analyze", "Cross-tabs, significance testing and advanced models"],
            ["Report", "Stories, reports and exports your client can read"],
          ].map(([stage, what]) => (
            <li key={stage}><strong>{stage}</strong><span>{what}</span></li>
          ))}
        </ol>
      </aside>
      <div className="auth-card">
        <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
        <h1 className="auth-title">Sign in</h1>
        <p className="auth-sub">Use your User ID or the email address on your account.</p>

        {notice && !error && !conflict && (
          <div className="auth-note info" data-testid="login-notice">{notice}</div>
        )}

        {conflict && (
          <div className="auth-note err" data-testid="login-conflict">
            <strong>{conflict.message}</strong>
            <div style={{ marginTop: 6 }}>
              {[
                conflict.existing.device || "An unrecognised device",
                since ? `signed in at ${since}` : null,
                lastActive ? `last active ${lastActive}` : null,
                statusWord,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div style={{ marginTop: 6 }}>
              You can sign in here and end that session, or sign out on that device first.
              Left alone, it releases itself after {minutesLabel(conflict.releasedAfterSeconds)} with
              no activity.
            </div>
            <div className="auth-actions" style={{ marginTop: 8 }}>
              {/*
                * THE WAY OUT. Without this the screen is a wall: correct
                * password, no entry, come back in fifteen minutes — which is
                * the P0-2 experience, and what §12 replaced. It is a separate,
                * explicitly-labelled button rather than a silent retry,
                * because ending a session that may hold unsaved work is the
                * user's decision to make and nobody else's.
                */}
              {conflict.canConfirmTakeover !== false && (
                <button
                  className="btn primary" type="button" data-testid="login-takeover"
                  onClick={() => void submit(undefined, true)} disabled={busy}
                >
                  {busy ? "Signing in…" : "Sign in here and end the other session"}
                </button>
              )}
              <button className="btn" type="button" data-testid="login-retry"
                onClick={() => void submit()} disabled={busy}>
                {busy ? "Trying…" : "Try again"}
              </button>
            </div>
            <div style={{ marginTop: 6, opacity: 0.85 }}>
              Anything unsaved on that device will not be saved.
            </div>
          </div>
        )}

        {recoveryCodes && (
          <div className="auth-note" data-testid="login-recovery-codes">
            <strong>Two-step sign-in is on. Save these recovery codes now.</strong>
            <div style={{ fontSize: 13, margin: "6px 0" }}>Each one signs you in once if you lose your phone. They are shown only this time.</div>
            <pre className="mono" style={{ columns: 2, fontSize: 14, margin: "8px 0", userSelect: "all" }}>{recoveryCodes.join("\n")}</pre>
            <button type="button" className="btn primary" data-testid="login-recovery-done" onClick={() => { window.location.href = next; }}>I have saved them — continue</button>
          </div>
        )}
        {error && <div className="auth-note err" data-testid="login-error">{error}</div>}
        {unverified && (
          <div className="auth-note info" data-testid="login-unverified">
            {resent ?? UNVERIFIED_HINT}
            {!resent && (
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn small" data-testid="login-resend" disabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    /* the password typed a moment ago goes with it: only the account's owner can have mail sent to its address */
                    const r = await fetch("/api/auth/verify", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "resend", identifier, password }) });
                    const d = (await r.json().catch(() => ({}))) as { message?: string; error?: string };
                    setResent(d.message ?? d.error ?? "That did not go through. Try again in a moment.");
                  } catch { setResent("Could not reach the server. Check your connection and try again."); } finally { setBusy(false); }
                }}>Send the confirmation link again</button>
              </div>
            )}
          </div>
        )}

        <form onSubmit={submit} noValidate>
          <div className="auth-field">
            <label htmlFor="login-identifier">User ID or email address</label>
            <input
              id="login-identifier"
              data-testid="login-identifier"
              className="input"
              autoComplete="username"
              autoFocus
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              onBlur={() => {
                const v = identifier.trim().toLowerCase();
                if (looksLikeEmail(v) && asked.current !== v) { asked.current = v; setPasswordInstead(false); void ask(v); }
              }}
            />
          </div>

          {!view.showPassword && (
            <div className="auth-note info" data-testid="login-sso-required">
              <strong>{ssoDomain}</strong> signs in to ResLens through its own single sign-on. Continue, and you will be sent to your organisation's sign-in page.
            </div>
          )}

          <div className="auth-field" hidden={!view.showPassword}>
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              data-testid="login-password"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {mfa?.kind === "enrol" && !mfaPass && (
            <div className="auth-field" data-testid="login-mfa-enrol">
              <label>Set up two-step sign-in</label>
              <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…), or type the key into it. Then enter the 6-digit code it shows.</div>
              {mfa.qrSvg && <div style={{ width: 180, height: 180, background: "#fff" }} data-testid="login-mfa-qr" dangerouslySetInnerHTML={{ __html: mfa.qrSvg }} />}
              <div className="mono" style={{ fontSize: 13, marginTop: 6, userSelect: "all" }} data-testid="login-mfa-secret">{mfa.secret}</div>
            </div>
          )}
          {mfa && !mfaPass && (
            <div className="auth-field">
              {useRecovery ? <>
                <label htmlFor="login-recovery">Recovery code</label>
                <input id="login-recovery" data-testid="login-recovery" className="input" autoComplete="off" value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value)} placeholder="XXXX-XXXX" />
              </> : <>
                <label htmlFor="login-mfa">6-digit code from your authenticator app</label>
                <input id="login-mfa" data-testid="login-mfa-code" className="input" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={7} value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/[^\d ]/g, ""))} />
              </>}
              {mfa.kind === "challenge" && <button type="button" className="ax-linkbtn" style={{ fontSize: 12.5, marginTop: 4 }} data-testid="login-use-recovery" onClick={() => setUseRecovery((v) => !v)}>{useRecovery ? "Use the code from my app" : "I don't have my phone: use a recovery code"}</button>}
            </div>
          )}

          <div className="auth-actions">
            <button
              className="btn primary"
              type="submit"
              data-testid="login-submit"
              disabled={busy || retryIn > 0}
            >
              {busy ? "Signing in…" : retryIn > 0 ? `Try again in ${retryIn}s` : view.primary === "sso" ? "Continue with single sign-on" : "Sign in"}
            </button>
            {view.offerSso && !mfa && (
              <button className="btn" type="button" data-testid="login-sso-continue" disabled={busy}
                onClick={async () => { setBusy(true); setError(null); const left = await goSso(); if (!left) setBusy(false); }}>
                Continue with single sign-on
              </button>
            )}
          </div>
          {view.offerPasswordInstead && (
            <div style={{ marginTop: 8 }}>
              <button type="button" className="ax-linkbtn" style={{ fontSize: 12.5 }} data-testid="login-password-instead" onClick={() => setPasswordInstead(true)}>
                Use a password instead (emergency access accounts only)
              </button>
            </div>
          )}
        </form>

        <div className="auth-alt">
          <a href={`/login/sso${next && next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`} data-testid="login-sso">Sign in with single sign-on</a>
          <a href="/forgot">Forgot password?</a>
          <a href="/signup">Create account</a>
        </div>
      </div>
    </div>
  );
}
