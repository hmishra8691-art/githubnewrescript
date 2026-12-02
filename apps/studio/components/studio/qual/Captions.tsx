"use client";
import React from "react";
import { CAPTION_NOTE, captionLines, captionQueue, type CaptionLine, type LiveTurn } from "@rescript/analytics";

/**
 * LIVE CAPTIONS (Q11): an observer chooses their language and each turn of a live transcript is shown with a
 * translation under it. What is sent, and what may be shown, is decided by `captionQueue` / `captionLines`
 * (new turns only, redacted before they leave, a caption that changed a number is flagged and not shown). The
 * translating is the Studio's own translation route: cached, the project's provider, metered to the project.
 */
export const CAPTION_LANGUAGES: [string, string][] = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["pt", "Portuguese"], ["it", "Italian"], ["nl", "Dutch"], ["hi", "Hindi"], ["ar", "Arabic"], ["zh", "Chinese"], ["ja", "Japanese"], ["ko", "Korean"], ["id", "Indonesian"], ["tr", "Turkish"], ["pl", "Polish"], ["ru", "Russian"], ["bn", "Bengali"], ["ta", "Tamil"], ["th", "Thai"], ["vi", "Vietnamese"]];

/* captions already made, kept for the page's life so a tab switch does not translate (and bill) them again */
const kept = new Map<string, Record<string, string>>();

export function useCaptions(surveyId: string, turns: LiveTurn[], source: string, target: string, names: string[] = []): { lines: CaptionLine[] | null; busy: boolean; error: string | null; redacted: number } {
  const store = `${surveyId}`;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [redacted, setRedacted] = React.useState(0);
  const failedAt = React.useRef<string | null>(null);
  /* one request at a time; when it lands the next batch (if any) is sent */
  const inFlight = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [round, setRound] = React.useState(0);
  const have = kept.get(store) ?? {};
  const signature = turns.map((t) => `${t.id}:${t.text.length}`).join("|");
  React.useEffect(() => {
    if (!target) { setError(null); return; }
    const q = captionQueue(turns, kept.get(store) ?? {}, { target, source, redact: { names } });
    /* after a failure the same turns are not sent again; a new turn (or another language) tries once more */
    if (!q.items.length || inFlight.current || failedAt.current === `${target}|${signature}`) return;
    inFlight.current = true;
    setBusy(true);
    void (async () => {
      let failed: string | null = null;
      try {
        const r = await fetch("/api/ai/translate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ surveyId, items: q.items, sourceLanguage: source || "en", targetLanguage: target, context: "A research interview. Translate what was said plainly; keep numbers as they are." }) });
        const j = (await r.json().catch(() => ({}))) as { translations?: Record<string, string>; error?: string | { message?: string } };
        const next = { ...(kept.get(store) ?? {}) };
        /* a turn the provider returned nothing for is marked, so it shows as "not shown" and is not asked for again */
        for (const it of q.items) if (j.translations && it.key in j.translations) next[it.key] = j.translations[it.key]; else if (r.ok) next[it.key] = "";
        kept.set(store, next);
        if (!r.ok || !j.translations) failed = typeof j.error === "string" ? j.error : j.error?.message ?? "The captions could not be translated.";
      } catch { failed = "The captions could not be translated: the Studio could not be reached."; }
      inFlight.current = false;
      if (failed) failedAt.current = `${target}|${signature}`;
      if (!mounted.current) return;
      setError(failed);
      if (!failed) setRedacted((n) => n + q.redacted);
      setBusy(false);
      setRound((n) => n + 1);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, target, source, store, round]);
  return { lines: target ? captionLines(turns, have, { target, source, redact: { names } }) : null, busy, error, redacted };
}

/** the language controls above a live transcript */
export function CaptionPicker({ source, setSource, target, setTarget, busy, error }: { source: string; setSource: (v: string) => void; target: string; setTarget: (v: string) => void; busy: boolean; error: string | null }) {
  return (
    <div className="ql-row" data-testid="qual-captions">
      <label>Spoken in <select className="select small" value={source} onChange={(e) => setSource(e.target.value)} data-testid="qual-captions-source">{CAPTION_LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
      <label>Captions in <select className="select small" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="qual-captions-target"><option value="">off</option>{CAPTION_LANGUAGES.filter(([c]) => c !== source).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
      {target && <span className="ql-muted" data-testid="qual-captions-note">{busy ? "Translating… " : ""}{CAPTION_NOTE}</span>}
      {error && <span className="badge warning" role="alert" data-testid="qual-captions-error">{error}</span>}
    </div>
  );
}

/** the caption under one turn: the translation, "waiting", or why it is not shown */
export function CaptionUnder({ line }: { line: CaptionLine | undefined }) {
  if (!line || line.state === "same_language") return null;
  if (line.state === "translated") return <div className="ql-muted" data-testid="qual-caption" data-state="translated" lang="">{line.caption}</div>;
  if (line.state === "waiting") return <div className="ql-muted" data-testid="qual-caption" data-state="waiting">…</div>;
  return <div className="ql-muted" data-testid="qual-caption" data-state="check">Translation not shown: {line.note}.</div>;
}
