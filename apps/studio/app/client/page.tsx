"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { api, useSession } from "@/lib/useSession";

/**
 * /client — THE CLIENT PORTAL (R7). Every report shared with the person signed in, by name, in one place: grouped
 * by project, carrying each report's own logo and colour, with where it stands in review. A report opens through
 * its own share link, so everything that link enforces (version, viewer rules, downloads) is enforced here too.
 */
interface Rep { name: string; kind: string; href: string; version: number | null; publishedAt: string | null; canDownload: boolean; status: string | null; sentence: string | null; openComments: number }
interface Payload { name: string; count: number; waiting: number; reviewsAvailable: boolean; groups: { from: string; logoUrl: string | null; color: string | null; reports: Rep[] }[] }
const LABEL: Record<string, string> = { approved: "Approved", changes_requested: "Changes requested", in_review: "In review", not_reviewed: "Waiting for your review" };
const day = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { dateStyle: "medium" }); };

export default function ClientPortalPage() {
  const { state, signOut } = useSession();
  const user = state.kind === "signed_in" ? state.user : null;
  const [data, setData] = React.useState<Payload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!user) return;
    void api<Payload>("/api/client-portal").then((r) => { if (r.ok) setData(r.data); else setError(r.error || "Your reports could not be loaded."); });
  }, [user]);
  if (!user) return null;
  return (
    <div className="acct-shell" data-testid="client-portal">
      <AccountHeader active="profile" user={user} onSignOut={signOut} />
      <h1 style={{ marginBottom: 4 }}>Your reports</h1>
      <p className="muted" style={{ maxWidth: 720 }}>Reports shared with you by name. Open one to read it, ask it a question, comment, and approve it or ask for changes.</p>
      {error && <p className="sd-warn" role="alert">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && data.count === 0 && <p data-testid="client-portal-empty">No reports have been shared with {user.email} yet. When someone shares one with you by name it appears here.</p>}
      {data && data.count > 0 && <p className="muted" data-testid="client-portal-summary">{data.count} report{data.count === 1 ? "" : "s"}{data.reviewsAvailable ? `, ${data.waiting} waiting for a decision` : ""}.</p>}
      {data?.groups.map((g) => (
        <section key={g.from} className="wt-card" style={{ marginBottom: 14, borderTop: g.color ? `4px solid ${g.color}` : undefined }} data-testid="client-portal-group">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {g.logoUrl && <img src={g.logoUrl} alt="" style={{ height: 28, maxWidth: 140, objectFit: "contain" }} referrerPolicy="no-referrer" />}
            <h2 style={{ margin: 0, fontSize: 16 }}>{g.from}</h2>
          </div>
          <table className="wt-table">
            <thead><tr><th>Report</th><th>Version</th><th>Published</th><th>Review</th><th /></tr></thead>
            <tbody>{g.reports.map((r) => (
              <tr key={r.href} data-testid="client-portal-report" data-status={r.status ?? ""}>
                <td><a href={r.href}>{r.name}</a> <span className="muted">· {r.kind}</span></td>
                <td>{r.version ?? "—"}</td>
                <td>{day(r.publishedAt)}</td>
                <td title={r.sentence ?? undefined}>{r.status ? LABEL[r.status] ?? r.status : "—"}{r.openComments ? <span className="muted"> · {r.openComments} open comment{r.openComments === 1 ? "" : "s"}</span> : null}</td>
                <td><a className="btn small" href={r.href}>Open</a></td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
