"use client";
import React from "react";
import { api } from "@/lib/useSession";
import type { SignInRules } from "@/lib/workspace/signInRules";

/**
 * A WORKSPACE'S SIGN-IN RULES, EDITABLE (2026-12-22).
 *
 * For a workspace's administrator, on the Workspace security page. Each field says what the platform allows, so
 * the limit is known before it is hit: a workspace can be stricter than the platform, never looser. The server
 * checks every field again and answers field by field; nothing is saved unless all of them pass. After a save the
 * form shows what the server says is now in force.
 */
interface Payload { rules: SignInRules; platform: SignInRules; minimums: { idleMinutes: number; releaseMinutes: number; maxHours: number; lockoutAfter: number; lockoutMinutes: number }; baselineChoices: string[] }
type Problems = Partial<Record<keyof SignInRules, string>>;
const roleLabel = (r: string) => (r === "none" ? "None: members see only what is shared with them" : `${r.charAt(0).toUpperCase()}${r.slice(1).replace(/_/g, " ")}`);

export function SignInRulesEditor({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) {
  const [data, setData] = React.useState<Payload | null>(null);
  const [form, setForm] = React.useState<Record<string, string>>({});
  const [problems, setProblems] = React.useState<Problems>({});
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const fill = (r: SignInRules) => setForm({ idleMinutes: String(r.idleMinutes), releaseMinutes: String(r.releaseMinutes), maxHours: String(r.maxHours), twoStep: r.twoStep, lockoutAfter: String(r.lockoutAfter), lockoutMinutes: String(r.lockoutMinutes), baselineRole: r.baselineRole ?? "none" });
  React.useEffect(() => {
    void api<Payload>("/api/security/rules").then((r) => { if (r.ok) { setData(r.data); fill(r.data.rules); } else if (r.status !== 401) setError(r.error); });
  }, []);

  const set = (k: string, v: string) => { setForm((f) => ({ ...f, [k]: v })); setProblems((p) => ({ ...p, [k]: undefined })); setNote(null); };
  const save = async () => {
    if (!data) return;
    /* the one change that reaches every member at their next sign-in is said before it is made */
    if (form.twoStep === "everyone" && data.rules.twoStep !== "everyone" && !window.confirm("Require two-step sign-in for everyone in this workspace?\n\nAt their next sign-in with a password, each member who has not set it up is walked through it with an authenticator app. People who sign in through single sign-on are not asked: your identity provider's own second step applies to them.")) return;
    setBusy(true); setError(null); setNote(null); setProblems({});
    const r = await api<{ rules: SignInRules; platform: SignInRules; changes?: string[]; unchanged?: boolean }>("/api/security/rules", { method: "PUT", json: { rules: form } });
    setBusy(false);
    if (!r.ok) {
      const found: Problems = {};
      for (const p of (r.data?.problems ?? []) as { field: keyof SignInRules; error: string }[]) found[p.field] = p.error;
      setProblems(found);
      setError(Object.keys(found).length ? "Nothing was saved. Correct the fields marked below." : r.error);
      return;
    }
    setData({ ...data, rules: r.data.rules, platform: r.data.platform });
    fill(r.data.rules);
    setNote(r.data.unchanged ? "Nothing changed." : `Saved: ${(r.data.changes ?? []).join("; ")}.`);
    if (!r.data.unchanged) onSaved();
  };

  if (error && !data) return <div className="auth-note err" data-testid="rules-error">{error}</div>;
  if (!data) return <p className="muted" style={{ fontSize: 13.5 }}>Loading…</p>;
  const p = data.platform, m = data.minimums;
  const num = (k: "idleMinutes" | "releaseMinutes" | "maxHours" | "lockoutAfter" | "lockoutMinutes", label: string, unit: string, hint: string, step = 1) => (
    <label className={`sec-field${problems[k] ? " bad" : ""}`}>
      <span className="sec-field-label">{label}</span>
      <span className="row" style={{ gap: 8, alignItems: "center" }}>
        <input className="input small" type="number" inputMode="decimal" step={step} data-testid={`rules-${k}`} value={form[k] ?? ""} onChange={(e) => set(k, e.target.value)} style={{ width: 96 }} aria-invalid={!!problems[k]} aria-describedby={`rules-${k}-hint`} />
        <span className="muted" style={{ fontSize: 13 }}>{unit}</span>
      </span>
      <span className="sec-field-hint" id={`rules-${k}-hint`}>{hint}</span>
      {problems[k] && <span className="sec-field-error" data-testid={`rules-${k}-error`}>{problems[k]}</span>}
    </label>
  );

  return (
    <div data-testid="rules-editor">
      <p className="muted" style={{ fontSize: 13, margin: "0 0 10px" }} data-testid="rules-floor">
        Your workspace can be stricter than the platform, never looser. Each field shows the platform&apos;s limit. Changes apply from everyone&apos;s next request; a session already older than a new, shorter limit ends then.
      </p>
      {error && <div className="auth-note err" data-testid="rules-error">{error}</div>}
      {note && !error && <div className="auth-note ok" data-testid="rules-note">{note}</div>}
      <div className="sec-fields">
        {num("idleMinutes", "Idle after", "minutes", `Between ${m.idleMinutes} and ${p.idleMinutes} (the platform's)`)}
        {num("releaseMinutes", "Session released after", "minutes without activity", `Between ${m.releaseMinutes} and ${p.releaseMinutes} (the platform's), and not less than the idle time`)}
        {num("maxHours", "Longest session", "hours", `Between ${m.maxHours} and ${p.maxHours} (the platform's)`, 0.5)}
        <label className={`sec-field${problems.twoStep ? " bad" : ""}`}>
          <span className="sec-field-label">Two-step sign-in</span>
          <select className="select small" data-testid="rules-twoStep" value={form.twoStep} onChange={(e) => set("twoStep", e.target.value)}>
            {p.twoStep !== "everyone" && <option value="admins">Required for administrators</option>}
            <option value="everyone">Required for everyone</option>
          </select>
          <span className="sec-field-hint">{p.twoStep === "everyone" ? "The platform requires it for everyone." : "Administrators always need it. It cannot be switched off."}</span>
          {problems.twoStep && <span className="sec-field-error" data-testid="rules-twoStep-error">{problems.twoStep}</span>}
        </label>
        {num("lockoutAfter", "Lock the account after", "wrong passwords", `Between ${m.lockoutAfter} and ${p.lockoutAfter} (the platform's)`)}
        {num("lockoutMinutes", "Keep it locked for", "minutes", `At least ${p.lockoutMinutes} (the platform's), at most 1440`)}
        <label className={`sec-field${problems.baselineRole ? " bad" : ""}`}>
          <span className="sec-field-label">Members&apos; baseline role</span>
          <select className="select small" data-testid="rules-baselineRole" value={form.baselineRole} onChange={(e) => set("baselineRole", e.target.value)}>
            {data.baselineChoices.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
          <span className="sec-field-hint">What every member gets on every project in the workspace, unless they have a role of their own (Workspace members).</span>
          {problems.baselineRole && <span className="sec-field-error">{problems.baselineRole}</span>}
        </label>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn small primary" type="button" data-testid="rules-save" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save rules"}</button>
        <button className="btn small" type="button" data-testid="rules-close" disabled={busy} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
