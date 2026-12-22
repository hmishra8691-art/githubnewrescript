"use client";
import React from "react";
import { api } from "@/lib/useSession";

/**
 * CREATE AN ACCOUNT.
 *
 * The screen does not redirect on success, which is the one thing about it
 * worth arguing over. Signing up mints a User ID that the person did not
 * choose and cannot change, and it is the string a colleague will type to
 * share a project with them. Dropping them straight onto the dashboard would
 * mean the only time it is shown prominently is a frame they never see.
 */

interface SignedUp {
  user: {
    userId: string;
    userCode: string;
    name: string;
    email: string;
    organization?: string | null;
  };
  invitationsClaimed?: number;
  workspaceJoined?: string | null;
  signedIn?: boolean;
}
/** The answer when the address has to be confirmed first (0133): no account details, no session. */
interface MustVerify { verify: "sent" | "not_sent"; email: string; message: string }
/** A workspace invitation as /api/auth/workspace-invite describes it (0129). */
interface WorkspaceInvite { workspace: string; email: string; asAdmin: boolean }

type Problems = Record<string, string>;

export default function SignupPage() {
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [organization, setOrganization] = React.useState("");
  const [jobTitle, setJobTitle] = React.useState("");
  const [problems, setProblems] = React.useState<Problems>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<SignedUp | null>(null);
  const [mustVerify, setMustVerify] = React.useState<MustVerify | null>(null);
  const [invited, setInvited] = React.useState(false);
  const [inviteToken, setInviteToken] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  /* a workspace invitation (0129): the link's token, and what the server said it is for */
  const [joinToken, setJoinToken] = React.useState<string | null>(null);
  const [join, setJoin] = React.useState<WorkspaceInvite | null>(null);
  const [joinProblem, setJoinProblem] = React.useState<string | null>(null);

  /*
   * THE INVITATION TOKEN IS SENT WITH THE FORM (0017).
   *
   * It used to be read only to change a line of copy, and this comment used
   * to explain why it was deliberately withheld: "the server matches waiting
   * invitations by email address, so a token pasted in by hand cannot grant
   * access to a project that was never offered to this address."
   *
   * That had it backwards. The token IS the offer — it was mailed to the
   * invitee and to nobody else — while the address proves nothing, because
   * signup does not verify one. Withholding the token meant the only check
   * was "did you type the invited address", which anybody can do.
   *
   * So it travels with the form now, and the server redeems it against
   * `rescript_accept_invitation`, which grants that one invitation and marks
   * it spent. A token that names nothing is ignored rather than refused: it
   * must not be possible to fail to create an account because a link was
   * stale.
   */
  React.useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("invite");
      setInviteToken(t && t.length >= 20 ? t : null);
      setInvited(Boolean(t));
    } catch { setInvited(false); }
  }, []);

  /*
   * A WORKSPACE INVITATION (0129): `?join=<token>`. The address is the invitation's and cannot be changed, and
   * there is no organisation to type: the account joins the inviting workspace. A link that is no longer good is
   * said here, before anything is filled in, and the form then creates an ordinary account in its own workspace.
   */
  React.useEffect(() => {
    let t: string | null = null;
    try { t = new URLSearchParams(window.location.search).get("join"); } catch { /* no address to read */ }
    if (!t || t.length < 20) return;
    void (async () => {
      const r = await api<WorkspaceInvite>(`/api/auth/workspace-invite?token=${encodeURIComponent(t)}`);
      if (!r.ok) { setJoinProblem(r.error); return; }
      setJoinToken(t); setJoin(r.data); setEmail(r.data.email);
    })();
  }, []);

  React.useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);

  /** Editing a field retracts the complaint about it; leave the others. */
  const clearProblem = (field: string) =>
    setProblems((p) => (p[field] ? { ...p, [field]: "" } : p));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setProblems({});
    const res = await api<SignedUp>("/api/auth/signup", {
      method: "POST",
      json: { name, email, password, confirmPassword, organization: join ? "" : organization, jobTitle, invite: inviteToken, ...(join && joinToken ? { workspaceInvite: joinToken } : {}) },
    });
    setBusy(false);
    if (res.ok) {
      /* the address is confirmed first: there is no session yet and nothing to continue to */
      const v = res.data as unknown as Partial<MustVerify>;
      if (v.verify === "sent" || v.verify === "not_sent") { setMustVerify({ verify: v.verify, email: String(v.email ?? email), message: String(v.message ?? "") }); return; }
      setDone(res.data);
      return;
    }
    // 400 and the duplicate-email 409 both answer with `problems`, keyed by
    // field name; anything else only has a sentence
    const found = (res.data?.problems ?? null) as Problems | null;
    if (found && Object.keys(found).length) setProblems(found);
    setError(res.error);
  };

  const copy = async () => {
    if (!done) return;
    try {
      await navigator.clipboard.writeText(done.user.userCode);
      setCopied(true);
    } catch {
      // clipboard access is refused outside a secure context; the code is on
      // screen and selectable, so there is nothing to recover from
      setError("Could not copy automatically — select the User ID and copy it.");
    }
  };

  if (mustVerify) {
    return (
      <div className="auth-shell">
        <div className="auth-card wide">
          <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
          <h1 className="auth-title">{mustVerify.verify === "sent" ? "Check your e-mail" : "Almost there"}</h1>
          <div className={mustVerify.verify === "sent" ? "auth-note ok" : "auth-note err"} data-testid="signup-verify" data-sent={mustVerify.verify}>{mustVerify.message}</div>
          <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
            The link works for 24 hours. Until you open it you cannot sign in. If it does not arrive, look in spam, then sign in with your password: the sign-in page can send it again.
          </p>
          <div className="auth-actions"><a className="btn primary" href="/login" data-testid="signup-to-login">Go to sign in</a></div>
        </div>
      </div>
    );
  }

  if (done) {
    const claimed = Number(done.invitationsClaimed ?? 0);
    return (
      <div className="auth-shell">
        <div className="auth-card wide">
          <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
          <h1 className="auth-title">Account created</h1>
          <p className="auth-sub">
            Welcome, {done.user.name} — your account is set up for {done.user.email}.
          </p>

          <div className="usercode-badge" data-testid="signup-usercode">
            {done.user.userCode}
            <small>YOUR USER ID</small>
          </div>
          <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, marginTop: 8 }}>
            This is the ID colleagues use to share projects with you. Keep it somewhere handy —
            you can sign in with it or with your email address.
          </p>

          {done.workspaceJoined && (
            <div className="auth-note ok" data-testid="signup-joined">You have joined {done.workspaceJoined}&apos;s workspace.</div>
          )}
          {claimed > 0 && (
            <div className="auth-note ok">
              You have been added to {claimed} project{claimed === 1 ? "" : "s"} you were invited to.
            </div>
          )}
          {done.signedIn === false && (
            <div className="auth-note info">
              Your account exists, but a session could not be started automatically. Sign in to
              continue.
            </div>
          )}
          {error && <div className="auth-note err">{error}</div>}

          <div className="auth-actions">
            <button className="btn" type="button" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy User ID"}
            </button>
            <button
              className="btn primary"
              type="button"
              data-testid="signup-continue"
              onClick={() => (window.location.href = "/")}
            >
              Continue to my projects
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-shell">
      <div className="auth-card wide">
        <div className="auth-brand">AI-ASSISTED RESEARCH WORKSPACE</div>
        <h1 className="auth-title">Create account</h1>
        <p className="auth-sub">You will be given a User ID that colleagues can share projects with.</p>

        {invited && (
          <div className="auth-note info">
            You have been invited to a project. Create your account with the email address the
            invitation was sent to and you will get access straight away.
          </div>
        )}
        {join && (
          <div className="auth-note info" data-testid="signup-join">
            You have been invited to join <strong>{join.workspace}</strong>&apos;s workspace{join.asAdmin ? " as a workspace administrator" : ""}. Create your account for {join.email} to accept.
          </div>
        )}
        {joinProblem && <div className="auth-note err" data-testid="signup-join-problem">{joinProblem} You can still create an account below; it will have a workspace of its own.</div>}
        {error && <div className="auth-note err">{error}</div>}

        <form onSubmit={submit} noValidate>
          <div className={`auth-field${problems.name ? " bad" : ""}`}>
            <label htmlFor="signup-name">Name</label>
            <input
              id="signup-name"
              data-testid="signup-name"
              className="input"
              autoComplete="name"
              autoFocus
              value={name}
              onChange={(e) => { setName(e.target.value); clearProblem("name"); }}
            />
            {problems.name && <div className="err">{problems.name}</div>}
          </div>

          <div className={`auth-field${problems.email ? " bad" : ""}`}>
            <label htmlFor="signup-email">Email address</label>
            <input
              id="signup-email"
              data-testid="signup-email"
              className="input"
              type="email"
              autoComplete="email"
              value={email}
              readOnly={!!join}
              onChange={(e) => { setEmail(e.target.value); clearProblem("email"); }}
            />
            {join && <div className="muted" style={{ fontSize: 12.5 }}>The invitation is for this address.</div>}
            {problems.email && <div className="err">{problems.email}</div>}
          </div>

          <div className={`auth-field${problems.password ? " bad" : ""}`}>
            <label htmlFor="signup-password">Password</label>
            <input
              id="signup-password"
              data-testid="signup-password"
              className="input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); clearProblem("password"); }}
            />
            {problems.password
              ? <div className="err">{problems.password}</div>
              : <div className="hint">At least 10 characters.</div>}
          </div>

          <div className={`auth-field${problems.confirmPassword ? " bad" : ""}`}>
            <label htmlFor="signup-confirm">Confirm password</label>
            <input
              id="signup-confirm"
              data-testid="signup-confirm"
              className="input"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); clearProblem("confirmPassword"); }}
            />
            {problems.confirmPassword && <div className="err">{problems.confirmPassword}</div>}
          </div>

          <div className={`auth-field${problems.organization ? " bad" : ""}`} hidden={!!join}>
            <label htmlFor="signup-organization">Organization <span className="muted">(optional)</span></label>
            <input
              id="signup-organization"
              data-testid="signup-organization"
              className="input"
              autoComplete="organization"
              value={organization}
              onChange={(e) => { setOrganization(e.target.value); clearProblem("organization"); }}
            />
            {problems.organization && <div className="err">{problems.organization}</div>}
            <div className="muted" style={{ fontSize: 12.5 }} data-testid="signup-organization-note">
              This names a new workspace of your own. To join your organisation&apos;s existing workspace, ask its administrator to invite you.
            </div>
          </div>

          <div className={`auth-field${problems.jobTitle ? " bad" : ""}`}>
            <label htmlFor="signup-jobtitle">Job title <span className="muted">(optional)</span></label>
            <input
              id="signup-jobtitle"
              data-testid="signup-jobtitle"
              className="input"
              autoComplete="organization-title"
              value={jobTitle}
              onChange={(e) => { setJobTitle(e.target.value); clearProblem("jobTitle"); }}
            />
            {problems.jobTitle && <div className="err">{problems.jobTitle}</div>}
          </div>

          <div className="auth-actions">
            <button className="btn primary" type="submit" data-testid="signup-submit" disabled={busy}>
              {busy ? "Creating account…" : "Create account"}
            </button>
          </div>
        </form>

        <div className="auth-alt">
          <span>Already have an account?</span>
          <a href="/login">Sign in</a>
        </div>
      </div>
    </div>
  );
}
