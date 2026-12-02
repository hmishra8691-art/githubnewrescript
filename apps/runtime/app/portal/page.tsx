"use client";
import React from "react";
import { begin, portalApi, when } from "@/components/portal/api";
import { Note, Shell } from "@/components/portal/Shell";

interface Card { id: string; title: string; state: string; canStart: boolean; canResume: boolean; attemptsLeft: number | null; reason: string | null; opensAt: string | null; closesAt: string | null; attempts: number; lastCompletedAt: string | null; canViewAnswers: boolean; canViewScores?: boolean; canViewTrends?: boolean; nextDue?: { at: string; overdue: boolean } | null; look: { template: string | null; name: string | null; words: { one: string; start: string; again: string }; accent: string }; diary?: Diary | null }
interface Diary { sentence: string; today: number | null; total: number; entryFor: number | null; nextOpensAt: string | null; compliance: number | null; days: { day: number; status: string }[]; tasks: { title: string; prompt: string | null; needs: string[] }[] }
interface Me { account: { respondentId: string; name: string | null }; assessments: Card[]; consent?: { needed: boolean; version: string; title: string; paragraphs: string[] }; notices?: { unread: number; items: { id: string; kind: string; title: string; body: string | null; assessmentId: string | null; assessment: string | null; at: string; read: boolean }[] } }

const LABEL: Record<string, string> = { open: "To do", in_progress: "In progress", upcoming: "Opens soon", completed: "Completed", closed: "Closed", suspended: "Paused" };

const DAY_WORD: Record<string, string> = { done: "entered", late: "entered late", missed: "missed", open: "open today", grace: "can still be made up", upcoming: "to come" };
const DAY_MARK: Record<string, string> = { done: "✓", late: "✓", missed: "✕", open: "•", grace: "…", upcoming: "" };
const NEED: Record<string, string> = { text: "words", photo: "a photo", video: "a video" };

/** a diary's days at a glance and what the next entry asks for; the status is said in words as well as shown */
function DiaryBlock({ d }: { d: Diary }) {
  return (
    <div className="pt-diary" data-testid="pt-diary">
      <p className="pt-diary-say" data-testid="pt-diary-sentence">{d.sentence}</p>
      <ol className="pt-days" aria-label="Diary days">
        {d.days.map((x) => (
          <li key={x.day} className={`pt-day is-${x.status}`} data-testid={`pt-day-${x.day}`} data-status={x.status}>
            <span aria-hidden="true">{DAY_MARK[x.status] || x.day}</span>
            <span className="pt-sr">Day {x.day}: {DAY_WORD[x.status] ?? x.status}</span>
          </li>
        ))}
      </ol>
      {d.entryFor !== null && d.tasks.length > 0 && (
        <ul className="pt-tasks" data-testid="pt-diary-tasks">
          {d.tasks.map((t, i) => (
            <li key={i}><strong>{t.title}</strong>{t.needs.length > 0 && <span className="pt-why"> · {t.needs.map((n) => NEED[n] ?? n).join(", ")}</span>}{t.prompt && <div className="pt-why">{t.prompt}</div>}</li>
          ))}
        </ul>
      )}
      {d.entryFor === null && d.nextOpensAt && <div data-testid="pt-diary-next">Next entry opens {when(d.nextOpensAt, true)}</div>}
    </div>
  );
}

function Tile({ c, onError }: { c: Card; onError: (m: string) => void }) {
  const [busy, setBusy] = React.useState(false);
  const go = async () => { setBusy(true); await begin(c.id, onError); setBusy(false); };
  return (
    <article className="pt-card pt-tile" data-testid={`pt-card-${c.state}`} style={{ "--pt-brand": c.look.accent } as React.CSSProperties}>
      <span className={`pt-chip is-${c.state}`}>{LABEL[c.state] ?? c.state}</span>
      {c.look.template && <span className="pt-kind" data-testid="pt-kind">{c.look.words.one}</span>}
      <h3>{c.title}</h3>
      <div className="pt-meta">
        {c.state === "upcoming" && c.opensAt && <div>Opens {when(c.opensAt, true)}</div>}
        {(c.state === "open" || c.state === "in_progress") && c.closesAt && <div>Open until {when(c.closesAt, true)}</div>}
        {c.lastCompletedAt && <div>Completed {when(c.lastCompletedAt)}</div>}
        {!c.diary && c.attempts > 1 && <div>{c.attempts} attempts</div>}
        {!c.diary && c.canStart && c.attempts > 0 && c.attemptsLeft !== null && <div>{c.attemptsLeft} {c.attemptsLeft === 1 ? "attempt" : "attempts"} left</div>}
        {c.nextDue && <div data-testid="pt-next-due">{c.nextDue.overdue ? "The next one is due now" : `Next one due ${when(c.nextDue.at)}`}</div>}
        {c.reason && <div>{c.reason}</div>}
      </div>
      {c.diary && <DiaryBlock d={c.diary} />}
      <div className="pt-actions">
        {c.canResume && <button type="button" className="pt-btn is-primary" onClick={go} disabled={busy} data-testid="pt-resume">Continue</button>}
        {c.canStart && <button type="button" className="pt-btn is-primary" onClick={go} disabled={busy} data-testid="pt-start">{c.diary?.entryFor ? (c.diary.entryFor === c.diary.today ? `Make today's entry (day ${c.diary.entryFor})` : `Make up day ${c.diary.entryFor}`) : c.attempts > 0 ? c.look.words.again : c.look.words.start}</button>}
        {c.attempts > 0 && <a className="pt-btn" href={`/portal/assessments/${c.id}`} data-testid="pt-view">{c.canViewScores ? "View my results" : c.canViewAnswers ? "View my answers" : "Details"}</a>}
      </div>
    </article>
  );
}

export default function PortalOverview() {
  const [me, setMe] = React.useState<Me | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(() => portalApi<Me>("me").then((r) => (r.ok ? setMe(r.data) : r.error.status !== 401 && setError(r.error.error))), []);
  React.useEffect(() => { void load(); }, [load]);
  const [agreed, setAgreed] = React.useState(false);
  const agree = async () => { const r = await portalApi("me", { action: "consent", version: me!.consent!.version }); if (r.ok) await load(); else setError(r.error.error); };

  const todo = (me?.assessments ?? []).filter((c) => ["open", "in_progress", "upcoming"].includes(c.state));
  const done = (me?.assessments ?? []).filter((c) => !["open", "in_progress", "upcoming"].includes(c.state));
  return (
    <Shell current="overview" who={me?.account}>
      <h1>{me?.account.name ? `Welcome, ${me.account.name}` : "Welcome"}</h1>
      <p className="pt-lead">Your assessments, and what you have completed.</p>
      {me?.assessments.some((c) => c.canViewTrends) && <p><a className="pt-btn" href="/portal/progress" data-testid="pt-progress">My progress over time</a></p>}
      {error && <Note kind="bad">{error}</Note>}
      {!me && !error && <p className="pt-empty">Loading…</p>}
      {me?.consent?.needed && (
        <div className="pt-card pt-notice" data-testid="pt-consent">
          <p className="pt-q">{me.consent.title}</p>
          {me.consent.paragraphs.map((t, i) => <p key={i}>{t}</p>)}
          <label className="pt-check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="pt-agree" /> <span>I have read this and agree.</span></label>
          <p style={{ margin: "10px 0 0" }}><button type="button" className="pt-btn is-primary" disabled={!agreed} onClick={agree} data-testid="pt-consent-give">Continue</button></p>
        </div>
      )}
      {me?.notices && me.notices.items.length > 0 && (
        <section aria-labelledby="pt-notices-h" data-testid="pt-notices">
          <div className="pt-row" style={{ justifyContent: "space-between" }}>
            <h2 id="pt-notices-h" style={{ marginBottom: 6 }}>Notifications{me.notices.unread > 0 ? ` (${me.notices.unread} new)` : ""}</h2>
            {me.notices.unread > 0 && <button type="button" className="pt-btn is-quiet" onClick={async () => { await portalApi("me", { action: "read_notices" }); await load(); }} data-testid="pt-notices-read">Mark all as read</button>}
          </div>
          <div className="pt-card">
            <ul className="pt-notices">
              {me.notices.items.slice(0, me.notices.unread > 0 ? 10 : 3).map((n) => (
                <li key={n.id} className={n.read ? "" : "is-new"}>
                  {n.assessmentId ? <a href={`/portal/assessments/${n.assessmentId}`}>{n.title}</a> : <span>{n.title}</span>}
                  <span className="pt-why"> {n.assessment ? `${n.assessment} · ` : ""}{when(n.at)}{n.read ? "" : " · new"}</span>
                  {n.body && <div className="pt-why">{n.body}</div>}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {me && !me.assessments.length && !me.consent?.needed && <div className="pt-card pt-empty" data-testid="pt-none">You have no assessments at the moment. When one is assigned to you it will appear here.</div>}
      {todo.length > 0 && (<><h2>To do</h2><div className="pt-grid">{todo.map((c) => <Tile key={c.id} c={c} onError={setError} />)}</div></>)}
      {done.length > 0 && (<><h2>Completed and closed</h2><div className="pt-grid">{done.map((c) => <Tile key={c.id} c={c} onError={setError} />)}</div></>)}
    </Shell>
  );
}
