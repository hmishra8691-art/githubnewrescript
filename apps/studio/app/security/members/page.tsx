"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { SecurityNav } from "@/components/security/SecurityNav";
import { api, useSession } from "@/lib/useSession";
import { MEMBER_ROLES, MEMBER_ROLE_LABEL, roleFromStored, type MemberRole } from "@/lib/workspace/memberRules";

/**
 * WORKSPACE MEMBERS (2026-12-14; migration 0129).
 *
 * Who is in this workspace, and the way to bring someone in: an invitation mailed to their address. It is the
 * only way since 0129; typing the organisation's name at sign-up used to do it, for anyone who knew the name,
 * which is why this page also asks its reader to look down the list once.
 *
 * Each member can be given a role of their own on the workspace's projects, made or unmade an administrator,
 * deactivated, or removed (patch 5). The page shows the controls; the server decides every change, and says why
 * when it refuses one (the only administrator, someone who owns projects, the last break-glass account).
 *
 * For a workspace administrator (their own workspace) or a platform administrator.
 */
interface Member { userId: string; name: string; email: string | null; userCode: string | null; status: string; workspaceAdmin: boolean; workspaceRole?: string | null; canManage?: boolean; platformAdmin: boolean; joinedAt: string | null; you: boolean }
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

  /** One change to one member. `confirm`: asked first, for the changes that take something away. */
  const change = async (m: Member, body: Record<string, unknown>, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(`m:${m.userId}`); setError(null); setNote(null);
    const r = await api<{ message?: string }>("/api/workspace/members", { method: "PATCH", json: { userId: m.userId, ...body } });
    /* the list is read again BEFORE the message is shown, so the page never says "done" over a row that still shows the old state */
    await load();
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    setNote(r.data.message ?? "Saved.");
  };

  const user = state.kind === "signed_in" ? state.user : null;
  const open = (data?.invitations ?? []).filter((i) => i.status === "open");
  const past = (data?.invitations ?? []).filter((i) => i.status !== "open").slice(0, 20);

  return (
    <div className="acct-shell">
      <AccountHeader active="security" user={user} onSignOut={signOut} />
      <SecurityNav active="members" />
      <div className="row" style={{ margin: "6px 0 4px", alignItems: "baseline" }}>
        <strong className="grow" data-testid="members-title">Workspace members{data?.workspace.name ? `: ${data.workspace.name}` : ""}</strong>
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
            Until 14 December 2026 an account could join a workspace by typing its organisation name at sign-up. Look down this list once: if someone here should not be, remove them.
            A member&apos;s role applies to the workspace&apos;s projects; a project shared with someone one by one keeps the role it was shared with.
          </p>
          <table className="grid" data-testid="members-list" style={{ maxWidth: 860, fontSize: 13.5 }}>
            <thead><tr><th>Name</th><th>User ID</th><th>In the workspace since</th><th>Role here</th><th>Account</th><th /></tr></thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.userId} data-testid="members-row">
                  <td>{m.name}{m.you ? " (you)" : ""}{m.email ? <div className="muted" style={{ fontSize: 12.5 }}>{m.email}</div> : null}</td>
                  <td className="mono">{m.userCode ?? "—"}</td>
                  <td>{day(m.joinedAt)}</td>
                  <td data-testid="members-role">{m.workspaceAdmin ? "Workspace administrator" : "Member"}{m.platformAdmin ? " · platform administrator" : ""}
                    {m.canManage ? (
                      <select className="select small" data-testid="members-role-select" aria-label={`${m.name}'s role on the workspace's projects`} disabled={busy !== null} style={{ display: "block", marginTop: 4 }}
                        value={roleFromStored(m.workspaceRole)} onChange={(e) => void change(m, { action: "set_role", role: e.target.value as MemberRole })}>
                        {MEMBER_ROLES.map((r) => <option key={r} value={r}>{MEMBER_ROLE_LABEL[r]}</option>)}
                      </select>
                    ) : (
                      <div className="muted" style={{ fontSize: 12.5 }}>{MEMBER_ROLE_LABEL[roleFromStored(m.workspaceRole)]}</div>
                    )}
                  </td>
                  <td>{m.status === "active" ? "Active" : <span className="chip warn">Deactivated</span>}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {m.canManage ? <>
                      <button className="btn small" data-testid="members-admin-toggle" disabled={busy !== null || (!m.workspaceAdmin && m.status !== "active")}
                        onClick={() => void change(m, { action: "set_admin", value: !m.workspaceAdmin }, m.workspaceAdmin ? `Remove ${m.name} as a workspace administrator?` : undefined)}>
                        {m.workspaceAdmin ? "Remove as admin" : "Make admin"}
                      </button>{" "}
                      {m.status === "active"
                        ? <button className="btn small" data-testid="members-deactivate" disabled={busy !== null}
                            onClick={() => void change(m, { action: "deactivate" }, `Deactivate ${m.name}'s account?\n\nThey are signed out now and cannot sign in until it is reactivated. They stay a member and keep what they own.`)}>Deactivate</button>
                        : <button className="btn small" data-testid="members-reactivate" disabled={busy !== null} onClick={() => void change(m, { action: "reactivate" })}>Reactivate</button>}{" "}
                      <button className="btn small danger" data-testid="members-remove" disabled={busy !== null}
                        onClick={() => void change(m, { action: "remove" }, `Remove ${m.name} from this workspace?\n\nThey lose the workspace's projects, including any shared with them one by one, and are signed out. Their account is not deleted: it moves to an empty workspace of its own.`)}>Remove</button>
                    </> : <span className="muted" style={{ fontSize: 12.5 }}>{m.you ? "You" : "Managed by the platform"}</span>}
                  </td>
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
