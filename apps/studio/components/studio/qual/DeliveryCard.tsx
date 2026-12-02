"use client";
import React from "react";
import { deliverySignals, type DeliveryReport } from "@rescript/analytics";
import type { WorkspaceView } from "./qualApi";

/**
 * DELIVERY SIGNALS (Q12), on an open transcript: pace, silences and filler words per participant turn, each
 * compared with the same participant's other turns. Measurements, with the note that they are not a reading of
 * emotion or truthfulness. With contact-detail access the word timings are in the workspace and are measured here;
 * without it the server measures and sends numbers only.
 */
const KIND: Record<string, string> = { slower: "Slower", faster: "Faster", long_pause: "Silence", late_start: "Late start", more_fillers: "Fillers" };
const mmss = (s: number | null) => (s === null ? "" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);

export function DeliveryCard({ t, ws, surveyId }: { t: WorkspaceView["transcripts"][number]; ws: WorkspaceView; surveyId: string | null }) {
  const [open, setOpen] = React.useState(false);
  const [remote, setRemote] = React.useState<DeliveryReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const local = React.useMemo(() => (open && ws.pii ? deliverySignals(t.segments, { language: t.language }) : null), [open, ws.pii, t.segments, t.language]);
  React.useEffect(() => {
    if (!open || ws.pii || !surveyId) return;
    let live = true;
    void fetch(`/api/surveys/${surveyId}/qual/delivery?transcript=${t.id}`, { cache: "no-store" }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!live) return; if (r.ok) setRemote(j.report as DeliveryReport); else setError(j.error ?? "The delivery signals could not be loaded."); }).catch(() => { if (live) setError("The delivery signals could not be loaded."); });
    return () => { live = false; };
  }, [open, ws.pii, surveyId, t.id]);
  if (t.source === "open_ends") return null;
  const r = local ?? remote;
  return (
    <div className="ql-section" data-testid="qual-delivery">
      <div className="ql-row"><b>Delivery signals</b><span className="ql-muted">pace, silences and filler words, from the word timings</span><span className="grow" />
        <button type="button" className="btn small" data-testid="qual-delivery-open" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
      {open && error && <p className="ql-muted" role="alert">{error}</p>}
      {open && !r && !error && <p className="ql-muted">Measuring…</p>}
      {open && r && (
        <div data-testid="qual-delivery-report">
          <p className="ql-muted" data-testid="qual-delivery-note">{r.note}</p>
          <p data-testid="qual-delivery-measured">{r.measured.turns} of {r.measured.of} participant turns measured ({r.measured.share}%). {r.observations.length} observation{r.observations.length === 1 ? "" : "s"}.</p>
          {r.caveats.length > 0 && <ul className="ql-muted" data-testid="qual-delivery-caveats">{r.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
          {r.speakers.filter((s) => s.role !== "moderator").length > 0 && (
            <div className="table-wrap"><table className="grid"><thead><tr><th>Participant</th><th>Turns measured</th><th>Usual pace (words a minute)</th><th>Usual silence before a turn (s)</th><th>Fillers and repeats per 100 words</th></tr></thead>
              <tbody>{r.speakers.filter((s) => s.role !== "moderator").map((s) => <tr key={s.speaker} data-testid="qual-delivery-speaker"><td>{s.speaker}</td><td>{s.measured} of {s.turns}</td><td>{s.wpm ?? "—"}</td><td>{s.latency ?? "—"}</td><td>{s.hesitationPer100 ?? "—"}</td></tr>)}</tbody></table></div>
          )}
          {r.observations.length > 0 && (
            <div className="table-wrap"><table className="grid"><thead><tr><th>Turn</th><th>Time</th><th>Who</th><th /><th>Observation</th></tr></thead>
              <tbody>{r.observations.map((o, i) => <tr key={i} data-testid="qual-delivery-observation" data-kind={o.kind}><td>{o.segmentId}</td><td>{mmss(o.at)}</td><td>{o.speaker}</td><td><span className="chip">{KIND[o.kind] ?? o.kind}</span></td><td>{o.text}</td></tr>)}</tbody></table></div>
          )}
        </div>
      )}
    </div>
  );
}
