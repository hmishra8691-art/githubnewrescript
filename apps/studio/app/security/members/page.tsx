"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { api, useSession } from "@/lib/useSession";

/**
 * WORKSPACE MEMBERS (2026-12-14; migration 0129).
 *
 * Who is in this workspace, and the way to bring someone in: an invitation mailed to their address. It is the
 * only way since 0129; typing the organisation's name at sign-up used to do it, for anyone who knew the name,
 * which is why this page also asks its reader to look down the list once.
 *
 * For a workspace administrator (their own workspace) or a platform administrator.
 */
interface Member { userId: string; name: string; email: string | null; userCode: string | null; status: string; workspaceAdmin: boolean; workspaceRole?: string | null; platformAdmin: boolean; joinedAt: string | null; you: boolean }
interface Invitation { id: string; email: string; makeAdmin: boolean; invitedBy: string | null; createdAt: string; expiresAt: string; status: "open" | "accepted" | "revoked" | "expired" }
interface Payload { workspace: { id: string; name: string }; members: Member[]; invitations: Invitation[]; invitationsUnavailable: string | null; canSendLinks: boolean }

const day = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—");
const STATUS: Record<Invitation["status"], string> = { open: "Waiting", accepted: "Accepted", revoked: "Withdrawn", expired: "Expired" };

export default function MembersPage() {
  const { state, signOut } = useSession({ redirectOnSignOut: true });
  const [data, setData] = React.useState<Payload | null>(null);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [email, setEmail] = React.useState("");
  const [makeAdmin, setMakeAdmin] = React.useState(false);

  const load = React.useCallback(async () => {
    const r = await api<Payload>("/api/workspace/members");
    if (!r.ok) {
      if (r.status === 403 || r.status === 503) setRefused(r.error); else if (r.status !== 401) setError(r.error);
      return;
    }
    setRefused(null); setData(r.data);
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  const invite = async (address = email, admin = makeAdmin) => {
    setBusy("invite"); setError(null); setNote(null);
    const r = await api<{ email: string; expiresAt: string; replaced: boolean }>("/api/workspace/members", { method: "POST", json: { email: address, makeAdmin: admin } });
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    setEmail(""); setMakeAdmin(false);
    setNote(`An invitation was sent to ${r.data.email}. The link works until ${day(r.data.expiresAt)}${r.data.replaced ? "; the earlier link no longer works" : ""}.`);
    await load();
  };
  const withdraw = async (i: Invitation) => {
    if (!window.confirm(`Withdraw the invitation to ${i.email}? The link in their e-mail will stop working.`)) return;
    setBusy(`w:${i.id}`); setError(null); setNote(null);
    const r = await api(`/api/workspace/members?id=${encodeURIComponent(i.id)}`, { method: "DELETE" });
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    await load();
  };

  const user = state.kind === "signed_in" ? state.user : null;
  const open = (data?.invitations ?? []).filter((i) => i.status === "open");
  const past = (data?.invitations ?? []).filter((i) => i.status !== "open").slice(0, 20);

  return (
    <div className="acct-shell">
      <AccountHeader active="security" user={user} onSignOut={signOut} />
      <div className="row" style={{ margin: "6px 0 4px", alignItems: "baseline" }}>
        <strong className="grow" data-testid="members-title">Workspace members{data?.workspace.name ? `: ${data.workspace.name}` : ""}</strong>
        <a href="/security" className="muted" style={{ fontSize: 14 }}>Back to sessions</a>
      </div>
      <p className="muted" style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 760, marginTop: 0 }}>
        Everyone in this workspace can open its projects, with the workspace&apos;s baseline role. People join by invitation only:
        the link is mailed to the address you enter and works for that address alone, once, for seven days.
      </p>

      {refused && <div className="auth-note err" data-testid="members-refused">{refused}</div>}
      {error && <div className="auth-note err" data-testid="members-error">{error}</div>}
      {note && !error && <div className="auth-note ok" data-testid="members-note">{note}</div>}

      {data && !refused && (
        <>
          <h2 style={{ fontSize: 16, margin: "18px 0 4px" }}>Invite someone</h2>
          {data.invitationsUnavailable && <div className="auth-note err" data-testid="members-unavailable">{data.invitationsUnavailable}</div>}
          {!data.canSendLinks && <div className="auth-note err" data-testid="members-no-links">Invitations cannot be sent from this server yet: its public address (STUDIO_PUBLIC_URL) is not set.</div>}
          <form className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap", margin: "6px 0 4px" }} onSubmit={(e) => { e.preventDefault(); void invite(); }}>
            <input className="input" type="email" data-testid="members-email" placeholder="colleague@yourcompany.com" value={email} onChange={(e) => setEmail(e.target.value)} style={{ maxWidth: 320 }} />
            <label className="row" style={{ gap: 6, alignItems: "center", fontSize: 13.5 }}>
              <input type="checkbox" data-testid="members-make-admin" checked={makeAdmin} onChange={(e) => setMakeAdmin(e.target.checked)} />
              as a workspace administrator
            </label>
            <button className="btn small primary" type="submit" data-testid="members-invite" disabled={busy !== null || !email.trim() || !!data.invitationsUnavailable || !data.canSendLinks}>{busy === "invite" ? "Sending…" : "Send invitation"}</button>
          </form>
          <p className="muted" style={{ fontSize: 12.5, maxWidth: 760, marginTop: 0 }}>
            A workspace administrator can invite people, read the workspace&apos;s security log and set up single sign-on. Someone who already has a ResLens account elsewhere is moved into this workspace when they accept.
          </p>

          {open.length > 0 && (
            <>
              <h2 style={{ fontSize: 16, margin: "18px 0 4px" }}>Waiting for an answer</h2>
              <table className="grid" data-testid="members-open" style={{ maxWidth: 860, fontSize: 13.5 }}>
                <thead><tr><th>Address</th><th>Invited by</th><th>Sent</th><th>Link works until</th><th /></tr></thead>
                <tbody>
                  {open.map((i) => (
                    <tr key={i.id} data-testid="members-open-row">
                      <td>{i.email}{i.makeAdmin ? <span className="chip" style={{ marginLeft: 6 }}>administrator</span> : null}</td>
                      <td>{i.invitedBy ?? "—"}</td><td>{day(i.createdAt)}</td><td>{day(i.expiresAt)}</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <button className="btn small" data-testid="members-resend" disabled={busy !== null} onClick={() => void invite(i.email, i.makeAdmin)}>Send again</button>{" "}
                        <button className="btn small danger" data-testid="members-withdraw" disabled={busy !== null} onClick={() => void withdraw(i)}>Withdraw</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          <h2 style={{ fontSize: 16, margin: "18px 0 4px" }}>Members ({data.members.length})</h2>
          <p className="muted" style={{ fontSize: 13, maxWidth: 760, marginTop: 0 }} data-testid="members-review">
            Until 14 December 2026 an account could join a workspace by typing its organisation name at sign-up. Look down this list once: if someone here should not be, tell the platform&apos;s administrator, who can disable the account.
          </p>
          <table className="grid" data-testid="members-list" style={{ maxWidth: 860, fontSize: 13.5 }}>
            <thead><tr><th>Name</th><th>User ID</th><th>In the workspace since</th><th>Role here</th><th>Account</th></tr></thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.userId} data-testid="members-row">
                  <td>{m.name}{m.you ? " (you)" : ""}{m.email ? <div className="muted" style={{ fontSize: 12.5 }}>{m.email}</div> : null}</td>
                  <td className="mono">{m.userCode ?? "—"}</td>
                  <td>{day(m.joinedAt)}</td>
                  <td data-testid="members-role">{m.workspaceAdmin ? "Workspace administrator" : "Member"}{m.platformAdmin ? " · platform administrator" : ""}
                    <div className="muted" style={{ fontSize: 12.5 }}>{m.workspaceRole === "none" ? "No project access unless shared" : m.workspaceRole ? `${m.workspaceRole.charAt(0).toUpperCase()}${m.workspaceRole.slice(1)} on the workspace's projects` : "The workspace's baseline role"}</div>
                  </td>
                  <td>{m.status === "active" ? "Active" : <span className="chip warn">Disabled</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {past.length > 0 && (
            <>
              <h2 style={{ fontSize: 16, margin: "18px 0 4px" }}>Earlier invitations</h2>
              <table className="grid" data-testid="members-past" style={{ maxWidth: 860, fontSize: 13.5 }}>
                <thead><tr><th>Address</th><th>Sent</th><th>Outcome</th></tr></thead>
                <tbody>{past.map((i) => <tr key={i.id}><td>{i.email}</td><td>{day(i.createdAt)}</td><td>{STATUS[i.status]}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </>
      )}
    </div>
  );
}
