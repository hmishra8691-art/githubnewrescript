"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { SecurityNav } from "@/components/security/SecurityNav";
import { adminMessage, isSsoOutcomeCode } from "@/lib/sso/messages";
import { NEW_ACCOUNT_ROLE_LABEL, NEW_ACCOUNT_ROLES, type NewAccountRole } from "@/lib/sso/provisionRules";
import { api, useSession } from "@/lib/useSession";

/**
 * SINGLE SIGN-ON SETUP (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 2).
 *
 * Three steps, in the order they have to happen: prove the workspace owns its e-mail domain, enter the identity
 * provider's details, run a test sign-in, and only then switch it on. The page never shows the client secret after
 * it is saved, and a test signs nobody in.
 *
 * A fourth, optional step (patch 3): make single sign-on the only way in. It asks for break-glass accounts first,
 * workspace administrators who keep a password and two-step sign-in for the day the provider cannot be reached.
 *
 * For a workspace administrator (their own workspace) or a platform administrator.
 */

interface DomainView {
  id: string; domain: string; status: "pending" | "verified" | "lapsed";
  record: { name: string; type: string; value: string };
  verifiedAt: string | null; lastCheckedAt: string | null; graceDaysLeft: number | null; lastError: string | null;
}
interface ConnectionView {
  protocol: string; mode: "off" | "allowed" | "required"; issuer: string | null; clientId: string | null;
  hasSecret: boolean; secretSetAt: string | null; testedAt: string | null; testedWithCurrentSettings: boolean;
  guestsMayUsePassword?: boolean;
  createAccounts?: boolean; newAccountRole?: NewAccountRole;
}
interface BreakGlassAccount { userId: string; name: string; email: string | null; status: string; workspaceAdmin: boolean; breakGlass: boolean; hasTwoStep: boolean; usable: boolean; you: boolean }
interface BreakGlassPayload { accounts: BreakGlassAccount[]; usable: number }
interface ConnectionPayload { connection: ConnectionView | null; redirectUri: string | null; unavailable: string | null }

const STATUS_WORDS: Record<string, string> = { pending: "Waiting for the DNS record", verified: "Verified", lapsed: "No longer verified" };
const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString() : "—");

export default function SsoSetupPage() {
  const { state, signOut } = useSession({ redirectOnSignOut: true });
  const [domains, setDomains] = React.useState<DomainView[] | null>(null);
  const [conn, setConn] = React.useState<ConnectionPayload | null>(null);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [testResult, setTestResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [newDomain, setNewDomain] = React.useState("");
  const [issuer, setIssuer] = React.useState("");
  const [clientId, setClientId] = React.useState("");
  const [secret, setSecret] = React.useState("");
  const [glass, setGlass] = React.useState<BreakGlassPayload | null>(null);
  const [glassError, setGlassError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const [d, c] = await Promise.all([api<{ domains: DomainView[] }>("/api/security/sso/domains"), api<ConnectionPayload>("/api/security/sso/connection")]);
    if (!d.ok) {
      if (d.status === 403 || d.status === 503) { setRefused(d.error); return; }
      if (d.status !== 401) setError(d.error);
      return;
    }
    setRefused(null);
    setDomains(d.data.domains);
    if (c.ok) {
      setConn(c.data);
      setIssuer((v) => v || c.data.connection?.issuer || "");
      setClientId((v) => v || c.data.connection?.clientId || "");
    } else if (c.status !== 401) setError(c.error);
    const g = await api<BreakGlassPayload>("/api/security/sso/break-glass");
    if (g.ok) { setGlass(g.data); setGlassError(null); } else if (g.status !== 401) { setGlass(null); setGlassError(g.error); }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  /* back from a test sign-in: a short code in the address, turned into its sentence here, then removed */
  React.useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const code = p.get("test");
    if (isSsoOutcomeCode(code)) setTestResult({ ok: code === "passed", text: adminMessage(code) });
    if (code) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(null); setNote(null);
    try { await fn(); } finally { setBusy(null); }
  };

  const claim = () => run("claim", async () => {
    const r = await api<{ domain: DomainView }>("/api/security/sso/domains", { method: "POST", json: { domain: newDomain } });
    if (!r.ok) { setError(r.error); return; }
    setNewDomain("");
    setNote(`Add the TXT record shown for ${r.data.domain.domain} at your DNS provider, then press "Check now".`);
    await load();
  });
  const check = (d: DomainView) => run(`check:${d.id}`, async () => {
    const r = await api<{ ok: boolean; message: string | null; domain: DomainView }>("/api/security/sso/domains", { method: "POST", json: { action: "check", id: d.id } });
    if (!r.ok) { setError(r.error); return; }
    if (r.data.ok) setNote(`${d.domain} is verified.`); else setError(r.data.message ?? `${d.domain} is not verified yet.`);
    await load();
  });
  const remove = (d: DomainView) => run(`remove:${d.id}`, async () => {
    if (!window.confirm(d.status === "verified" ? `Remove ${d.domain}? People with that address will no longer be able to use single sign-on.` : `Remove the claim on ${d.domain}?`)) return;
    const r = await api(`/api/security/sso/domains?id=${encodeURIComponent(d.id)}`, { method: "DELETE" });
    if (!r.ok) { setError(r.error); return; }
    await load();
  });
  const saveProvider = () => run("save", async () => {
    const r = await api<{ connection: ConnectionView; switchedOff?: boolean }>("/api/security/sso/connection", { method: "PUT", json: { issuer, clientId, clientSecret: secret } });
    if (!r.ok) { setError(r.error); return; }
    setSecret(""); setTestResult(null);
    setNote(r.data.switchedOff ? "Saved. Single sign-on was switched off because the details changed: run a test sign-in, then switch it on again." : "Saved. Run a test sign-in next.");
    await load();
  });
  const test = () => run("test", async () => {
    const r = await api<{ url: string }>("/api/security/sso/connection", { method: "POST", json: { action: "test" } });
    if (!r.ok) { setTestResult({ ok: false, text: r.error }); return; }
    window.location.href = r.data.url;
  });
  const setMode = (mode: "off" | "allowed" | "required") => run("mode", async () => {
    if (mode === "required" && !window.confirm("Make single sign-on the only way in?\n\nPeople in your verified domains will no longer be able to sign in with a password or reset one. Break-glass accounts keep theirs. Those people are signed out now and sign in again through your identity provider; you stay signed in. You can switch back at any time.")) return;
    const r = await api<{ connection: ConnectionView }>("/api/security/sso/connection", { method: "PUT", json: { mode } });
    if (!r.ok) { setError(r.error); return; }
    setNote(mode === "required" ? "Single sign-on is now required. Passwords are off for people in your verified domains; break-glass accounts keep theirs."
      : mode === "allowed" ? "Single sign-on is on. People in your verified domains can use it; passwords still work." : "Single sign-on is off.");
    await load();
  });
  const setBreakGlass = (a: BreakGlassAccount, on: boolean) => run(`glass:${a.userId}`, async () => {
    const r = await api<{ warning?: string }>("/api/security/sso/break-glass", { method: "PUT", json: { userId: a.userId, breakGlass: on } });
    if (!r.ok) { setError(r.error); return; }
    setNote(r.data.warning ?? (on ? `${a.name} is now a break-glass account.` : `${a.name} is no longer a break-glass account.`));
    await load();
  });
  const setProvisioning = (change: { createAccounts?: boolean; newAccountRole?: NewAccountRole }) => run("provision", async () => {
    const r = await api("/api/security/sso/connection", { method: "PUT", json: change });
    if (!r.ok) { setError(r.error); return; }
    await load();
  });
  const setGuests = (allowed: boolean) => run("guests", async () => {
    const r = await api("/api/security/sso/connection", { method: "PUT", json: { guestsMayUsePassword: allowed } });
    if (!r.ok) { setError(r.error); return; }
    await load();
  });

  const user = state.kind === "signed_in" ? state.user : null;
  const c = conn?.connection ?? null;
  const verified = (domains ?? []).filter((d) => d.status === "verified").length;

  return (
    <div className="acct-shell">
      <AccountHeader active="security" user={user} onSignOut={signOut} />
      <SecurityNav active="sso" />
      <div className="row" style={{ margin: "6px 0 4px", alignItems: "baseline" }}>
        <strong className="grow" data-testid="sso-title">Single sign-on</strong>
      </div>
      <p className="muted" style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 760, marginTop: 0 }}>
        Let people in your organisation sign in to ResLens through your identity provider (Okta, Microsoft Entra ID,
        Google Workspace and others that speak OpenID Connect). Passwords keep working beside it unless you choose otherwise in step 4.
      </p>

      {refused && <div className="auth-note err" data-testid="sso-refused">{refused}</div>}
      {conn?.unavailable && <div className="auth-note err" data-testid="sso-unavailable">Single sign-on cannot be used on this server yet. {conn.unavailable}</div>}
      {error && <div className="auth-note err" data-testid="sso-error">{error}</div>}
      {note && !error && <div className="auth-note ok" data-testid="sso-note">{note}</div>}

      {!refused && domains && (
        <>
          {/* ---------------------------------------------------------------- 1. domains */}
          <h2 style={{ fontSize: 16, margin: "18px 0 4px" }}>1. Prove your e-mail domain</h2>
          <p className="muted" style={{ fontSize: 14, maxWidth: 760, marginTop: 0 }}>
            Single sign-on only signs in addresses in a domain you have verified. Add the TXT record at your DNS provider; it can take a few minutes to an hour to become visible.
          </p>
          <div className="row" style={{ gap: 8, margin: "6px 0 10px" }}>
            <input className="input" data-testid="sso-domain-input" placeholder="acme.com" value={newDomain} onChange={(e) => setNewDomain(e.target.value)} style={{ maxWidth: 280 }} />
            <button className="btn small" data-testid="sso-domain-add" disabled={busy !== null || !newDomain.trim()} onClick={() => void claim()}>Add domain</button>
          </div>
          {domains.length === 0 && <p className="muted" data-testid="sso-no-domains">No domain claimed yet.</p>}
          {domains.map((d) => (
            <div key={d.id} className="card" data-testid="sso-domain" data-status={d.status} style={{ padding: 12, margin: "0 0 10px" }}>
              <div className="row" style={{ gap: 8, alignItems: "baseline" }}>
                <strong className="mono">{d.domain}</strong>
                <span className={d.status === "verified" ? "chip on" : "chip warn"}>{STATUS_WORDS[d.status]}</span>
                <span className="grow" />
                <button className="btn small" disabled={busy !== null} data-testid="sso-domain-check" onClick={() => void check(d)}>{busy === `check:${d.id}` ? "Checking…" : "Check now"}</button>
                <button className="btn small danger" disabled={busy !== null} data-testid="sso-domain-remove" onClick={() => void remove(d)}>Remove</button>
              </div>
              {d.status !== "verified" || d.graceDaysLeft !== null ? (
                <table className="grid" style={{ marginTop: 8, fontSize: 13.5 }}>
                  <tbody>
                    <tr><th style={{ width: 90 }}>Type</th><td className="mono">{d.record.type}</td></tr>
                    <tr><th>Name</th><td className="mono" data-testid="sso-record-name">{d.record.name}</td></tr>
                    <tr><th>Value</th><td className="mono" data-testid="sso-record-value" style={{ wordBreak: "break-all" }}>{d.record.value}</td></tr>
                  </tbody>
                </table>
              ) : null}
              {d.graceDaysLeft !== null && (
                <div className="auth-note err" style={{ marginTop: 8 }}>The DNS record is missing. Put it back within {d.graceDaysLeft} day{d.graceDaysLeft === 1 ? "" : "s"}, or single sign-on stops for this domain.</div>
              )}
              <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                {d.status === "verified" ? `Verified ${when(d.verifiedAt)}. ` : ""}Last checked {when(d.lastCheckedAt)}.{d.lastError && d.status !== "verified" ? ` ${d.lastError}` : ""}
              </div>
            </div>
          ))}

          {/* ---------------------------------------------------------------- 2. the provider */}
          <h2 style={{ fontSize: 16, margin: "22px 0 4px" }}>2. Connect your identity provider</h2>
          <p className="muted" style={{ fontSize: 14, maxWidth: 760, marginTop: 0 }}>
            Create an OpenID Connect web application at your provider and give it this sign-in redirect address:
          </p>
          <div className="mono" data-testid="sso-redirect-uri" style={{ fontSize: 13.5, padding: "8px 10px", background: "var(--c-surface-2, #f3f1ec)", borderRadius: 6, wordBreak: "break-all", maxWidth: 760 }}>
            {conn?.redirectUri ?? "Not available: this server's public address is not set."}
          </div>
          <div style={{ display: "grid", gap: 10, maxWidth: 560, marginTop: 12 }}>
            <label style={{ fontSize: 13 }}>Issuer
              <input className="input" data-testid="sso-issuer" placeholder="https://acme.okta.com" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
            </label>
            <label style={{ fontSize: 13 }}>Client ID
              <input className="input" data-testid="sso-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
            </label>
            <label style={{ fontSize: 13 }}>Client secret
              <input className="input" data-testid="sso-client-secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password"
                placeholder={c?.hasSecret ? "A secret is stored. Leave empty to keep it." : ""} />
            </label>
            {c?.hasSecret && <div className="muted" style={{ fontSize: 12.5 }}>A client secret is stored (set {when(c.secretSetAt)}). It is never shown again.</div>}
            <div><button className="btn small primary" data-testid="sso-save" disabled={busy !== null || !!conn?.unavailable} onClick={() => void saveProvider()}>{busy === "save" ? "Saving…" : "Save provider"}</button></div>
          </div>

          {/* ---------------------------------------------------------------- 3. test and switch */}
          <h2 style={{ fontSize: 16, margin: "22px 0 4px" }}>3. Test it, then switch it on</h2>
          <p className="muted" style={{ fontSize: 14, maxWidth: 760, marginTop: 0 }}>
            A test sends you to your provider and back and shows what happened. It signs nobody in and changes nothing else.
          </p>
          {testResult && <div className={testResult.ok ? "auth-note ok" : "auth-note err"} data-testid="sso-test-result">{testResult.text}</div>}
          <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button className="btn small" data-testid="sso-test" disabled={busy !== null || !c} onClick={() => void test()}>{busy === "test" ? "Opening your provider…" : "Run a test sign-in"}</button>
            <span className="muted" style={{ fontSize: 13 }} data-testid="sso-tested">
              {!c ? "Save the provider first." : c.testedWithCurrentSettings ? `Last test passed ${when(c.testedAt)}.` : c.testedAt ? "The details changed since the last test that passed." : "Not tested yet."}
            </span>
          </div>
          <div className="row" style={{ gap: 8, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
            <span data-testid="sso-mode" data-mode={c?.mode ?? "off"}>
              Single sign-on is <strong>{c?.mode === "allowed" ? "on (passwords also work)" : c?.mode === "required" ? "required (passwords off)" : "off"}</strong>.
            </span>
            {c?.mode === "allowed" || c?.mode === "required"
              ? <button className="btn small danger" data-testid="sso-switch-off" disabled={busy !== null} onClick={() => void setMode("off")}>Switch off</button>
              : <button className="btn small primary" data-testid="sso-switch-on" disabled={busy !== null || !c?.testedWithCurrentSettings || verified === 0}
                  title={!c ? "Save the provider first" : verified === 0 ? "Verify a domain first" : !c.testedWithCurrentSettings ? "Run a test sign-in that passes first" : undefined}
                  onClick={() => void setMode("allowed")}>Switch on</button>}
          </div>
          <h3 style={{ fontSize: 14.5, margin: "18px 0 4px" }}>People who are new to ResLens</h3>
          <label className="row" style={{ gap: 8, alignItems: "center", fontSize: 14, maxWidth: 760 }}>
            <input type="checkbox" data-testid="sso-create-accounts" disabled={busy !== null || !c} checked={c?.createAccounts === true} onChange={(e) => void setProvisioning({ createAccounts: e.target.checked })} />
            <span>Create their account on first sign-in. It applies to anyone your identity provider lets in whose address is in one of your verified domains.</span>
          </label>
          {c?.createAccounts ? (
            <label style={{ display: "block", fontSize: 13, margin: "8px 0 0", maxWidth: 560 }}>A new account starts as
              <select className="select" data-testid="sso-new-account-role" disabled={busy !== null} value={c.newAccountRole ?? "viewer"} onChange={(e) => void setProvisioning({ newAccountRole: e.target.value as NewAccountRole })}>
                {NEW_ACCOUNT_ROLES.map((r) => <option key={r} value={r}>{NEW_ACCOUNT_ROLE_LABEL[r]}</option>)}
              </select>
            </label>
          ) : (
            <p className="muted" style={{ fontSize: 13, maxWidth: 760, margin: "6px 0 0" }} data-testid="sso-create-off">
              Off: single sign-on signs in only people who already have a ResLens account in this workspace. Invite the others from Workspace members.
            </p>
          )}
          <p className="muted" style={{ fontSize: 12.5, maxWidth: 760, margin: "6px 0 0" }}>
            Someone you have invited from Workspace members joins as you invited them, whatever is chosen here. Each account created is written to the security log.
          </p>

          {/* ---------------------------------------------------------------- 4. the only way in */}
          <h2 style={{ fontSize: 16, margin: "22px 0 4px" }}>4. Make it the only way in (optional)</h2>
          <p className="muted" style={{ fontSize: 14, maxWidth: 760, marginTop: 0 }}>
            When single sign-on is required, people in your verified domains can no longer sign in with a ResLens password or reset one.
            First choose at least one <strong>break-glass account</strong>: a workspace administrator who keeps a password, always with two-step sign-in,
            so that somebody can still get in and switch this back on a day your identity provider cannot be reached. Every sign-in with one is marked in the security log.
            A break-glass account sets two-step sign-in up the first time it signs in with its password after being chosen.
          </p>
          {glassError && <div className="auth-note err" data-testid="sso-glass-error">{glassError}</div>}
          {glass && (
            <table className="grid" data-testid="sso-glass" style={{ maxWidth: 760, fontSize: 13.5 }}>
              <thead><tr><th>Workspace administrator</th><th>Two-step sign-in</th><th>Break-glass</th><th /></tr></thead>
              <tbody>
                {glass.accounts.length === 0 && <tr><td colSpan={4} className="muted">This workspace has no workspace administrator yet.</td></tr>}
                {glass.accounts.map((a) => (
                  <tr key={a.userId} data-testid="sso-glass-row" data-usable={a.usable ? "yes" : "no"}>
                    <td>{a.name}{a.you ? " (you)" : ""}{a.email ? <div className="muted" style={{ fontSize: 12.5 }}>{a.email}</div> : null}</td>
                    <td>{a.hasTwoStep ? "Set up" : (a.breakGlass ? "Not set up. It is set up the next time this account signs in with its password (not through single sign-on)." : "Not set up")}</td>
                    <td>
                      {!a.breakGlass ? "No" : a.usable ? <span className="chip on">Yes</span>
                        : <span className="chip warn">Yes, but would not work: {a.status !== "active" ? "the account is disabled" : !a.workspaceAdmin ? "no longer a workspace administrator" : "two-step sign-in is not set up"}</span>}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button className="btn small" data-testid="sso-glass-toggle" disabled={busy !== null || (!a.breakGlass && (!a.workspaceAdmin || a.status !== "active"))} onClick={() => void setBreakGlass(a, !a.breakGlass)}>
                        {a.breakGlass ? "Remove" : "Make break-glass"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {c?.mode === "required" && glass && glass.usable === 0 && (
            <div className="auth-note err" data-testid="sso-glass-none">No break-glass account would work right now. If your identity provider fails, nobody in this workspace can sign in. Fix one above, or switch back to "on (passwords also work)".</div>
          )}
          <label className="row" style={{ gap: 8, alignItems: "center", margin: "12px 0 0", fontSize: 14, maxWidth: 760 }}>
            <input type="checkbox" data-testid="sso-guests" disabled={busy !== null || !c} checked={c?.guestsMayUsePassword !== false} onChange={(e) => void setGuests(e.target.checked)} />
            <span>Accounts outside your verified domains (outside consultants, for example) may still sign in with a password and two-step sign-in rules as usual.</span>
          </label>
          <div className="row" style={{ gap: 8, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
            {c?.mode === "required"
              ? <button className="btn small" data-testid="sso-unrequire" disabled={busy !== null} onClick={() => void setMode("allowed")}>Allow passwords again</button>
              : <button className="btn small danger" data-testid="sso-require" disabled={busy !== null || c?.mode !== "allowed" || !glass || glass.usable === 0}
                  title={c?.mode !== "allowed" ? "Switch single sign-on on first" : !glass || glass.usable === 0 ? "Choose a break-glass account that has two-step sign-in set up first" : undefined}
                  onClick={() => void setMode("required")}>Require single sign-on</button>}
            <span className="muted" style={{ fontSize: 13 }}>
              {c?.mode === "required" ? "Passwords are off for people in your verified domains." : c?.mode !== "allowed" ? "Switch single sign-on on first." : !glass || glass.usable === 0 ? "Choose a break-glass account with two-step sign-in set up first." : "Ready."}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
