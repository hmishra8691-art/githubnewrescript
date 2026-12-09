"use client";
import React from "react";
import { voiceLang } from "./voiceDockCore";

/**
 * THE TRANSCRIPT OF A LIVE SESSION, WHILE IT RUNS (2026-12-10) — for the participant's page, the observer's back
 * room and the moderator's console.
 *
 * `useLiveCaptioning` runs the browser's speech recogniser on this person's own speech while they may be captioned
 * (the room is live and recorded, they agreed to the recording, their microphone is on) and hands each finished
 * phrase, with when it started and ended, to the room. `LiveTranscriptPanel` shows what the room sends back: every
 * speaker's lines in time order, the speaker's handle and the minute and second on each line.
 *
 * TWO SOURCES, SAID ON THE PAGE. A line heard live by a browser is the first draft; the same speech transcribed
 * from the recording replaces it about a minute later and is the one kept. Each line carries which it is
 * (`data-source`), and a live line is drawn lighter.
 *
 * NOTHING HERE TOUCHES THE CALL OR THE RECORDING. The recogniser is a separate reader of the microphone: it may be
 * absent (Firefox), blocked, or stop on its own after a silence — it is restarted, with a growing pause so a
 * recogniser that keeps failing is not hammered, and any failure only means this person's lines arrive with the
 * recording's transcription instead of at once.
 */

type Recognizer = {
  lang: string; continuous: boolean; interimResults: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
function recognizerCtor(): (new () => Recognizer) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type CaptioningState = "off" | "listening" | "unsupported" | "blocked";

export function useLiveCaptioning(o: { /** may this person be captioned now */ on: boolean; lang?: string; /** the room's clock, epoch ms */ now: () => number; onPhrase: (text: string, startMs: number, endMs: number) => void }): { state: CaptioningState; interim: string } {
  const [state, setState] = React.useState<CaptioningState>("off");
  const [interim, setInterim] = React.useState("");
  const ref = React.useRef(o); ref.current = o;
  React.useEffect(() => {
    if (!o.on) { setState((s) => (s === "blocked" || s === "unsupported" ? s : "off")); setInterim(""); return; }
    const Ctor = recognizerCtor();
    if (!Ctor) { setState("unsupported"); return; }
    let alive = true, rec: Recognizer | null = null, timer: ReturnType<typeof setTimeout> | null = null;
    let fails = 0, phraseStart = 0;
    const begin = () => {
      if (!alive) return;
      const r = new Ctor();
      r.lang = voiceLang(ref.current.lang, document.documentElement.lang, navigator.language);
      r.continuous = true; r.interimResults = true;
      r.onresult = (e) => {
        let fin = "", mid = "";
        for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; const t = res[0]?.transcript ?? ""; if (res.isFinal) fin += t; else mid += t; }
        const now = ref.current.now();
        if ((mid.trim() || fin.trim()) && !phraseStart) phraseStart = now;
        setInterim(mid.trim());
        if (fin.trim()) { fails = 0; try { ref.current.onPhrase(fin.trim(), phraseStart || now, now); } catch { /* the room's problem, not the recogniser's */ } phraseStart = 0; }
      };
      r.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { alive = false; setState("blocked"); }
        else if (e.error !== "no-speech" && e.error !== "aborted") fails++;
      };
      r.onend = () => {
        rec = null; setInterim(""); phraseStart = 0;
        if (!alive) return;
        /* Chrome ends a continuous session after a silence: start again, more slowly if it keeps failing */
        timer = setTimeout(begin, Math.min(15_000, 300 + fails * 1500));
      };
      rec = r;
      try { r.start(); setState("listening"); } catch { fails++; rec = null; timer = setTimeout(begin, Math.min(15_000, 1000 + fails * 1500)); }
    };
    begin();
    return () => { alive = false; if (timer) clearTimeout(timer); try { rec?.abort(); } catch { /* */ } setInterim(""); };
  }, [o.on]); // eslint-disable-line react-hooks/exhaustive-deps
  return { state, interim };
}

export interface LiveTranscriptLine { id: string; memberId: string; speaker: string; role: "moderator" | "participant"; start: number; end: number; text: string; source: "live" | "recording" }

const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
const CSS = `
.lt{border:1px solid #d0d5dd;border-radius:12px;background:#fff;margin:10px 0;display:flex;flex-direction:column;min-height:0}
.lt-head{display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid #eef0f3;font:600 14px system-ui,-apple-system,Segoe UI,sans-serif;color:#1f2a44}
.lt-head .lt-dot{width:8px;height:8px;border-radius:50%;background:#98a2b3}
.lt-head .lt-dot.on{background:#16a34a;box-shadow:0 0 0 3px rgba(22,163,74,.18)}
.lt-head small{font-weight:400;color:#5b6475;font-size:12.5px}
.lt-head button{margin-left:auto;border:1px solid #c5cad3;background:#fff;border-radius:8px;padding:4px 10px;font:inherit;font-weight:400;font-size:13px;cursor:pointer;color:#344054}
.lt-body{overflow:auto;max-height:min(38vh,340px);padding:8px 12px;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#1f2a44}
.lt-line{margin:0 0 8px;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;align-items:baseline}
.lt-who{font-weight:600;white-space:nowrap}
.lt-who.mod{color:#1d4fb8}
.lt-who.me{color:#0f766e}
.lt-time{color:#667085;font-size:12.5px;font-variant-numeric:tabular-nums;margin-left:6px;font-weight:400}
.lt-line[data-source="live"] .lt-text{color:#475467}
.lt-now{color:#667085;font-style:italic}
.lt-note{color:#5b6475;font-size:13px;margin:0 0 6px}
@media (max-width:640px){.lt-line{grid-template-columns:1fr}.lt-body{max-height:32vh}}
`;

export function LiveTranscriptPanel({ lines, me, interim, captioning, note, extra }: {
  lines: readonly LiveTranscriptLine[];
  /** this viewer's member id: their own lines are marked "You" */
  me?: string | null;
  /** the words being heard from this viewer right now */
  interim?: string;
  captioning?: CaptioningState;
  /** a line above the transcript (why it is empty, what is not configured) */
  note?: React.ReactNode;
  /** drawn under one line (a translation) */
  extra?: (line: LiveTranscriptLine) => React.ReactNode;
}) {
  const [open, setOpen] = React.useState(true);
  const body = React.useRef<HTMLDivElement | null>(null);
  const stick = React.useRef(true);
  const last = lines[lines.length - 1];
  /* follow the newest line unless the reader scrolled up to read something */
  React.useEffect(() => { const el = body.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [lines.length, last?.text, interim, open]);
  const who = (l: LiveTranscriptLine) => (me && l.memberId === me ? `You (${l.speaker})` : l.speaker);
  const status = captioning === "listening" ? "your words appear as you speak" : captioning === "unsupported" ? "this browser has no live speech recognition: your words appear about a minute after you say them" : captioning === "blocked" ? "speech recognition is blocked in this browser: your words appear about a minute after you say them" : "";
  return (
    <section className="lt" data-testid="live-transcript" data-captioning={captioning ?? ""} data-lines={lines.length} aria-label="Live transcript">
      <style>{CSS}</style>
      <div className="lt-head">
        <span className={`lt-dot${captioning === "listening" ? " on" : ""}`} aria-hidden="true" />
        Live transcript {status && <small data-testid="live-transcript-status">— {status}</small>}
        <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} data-testid="live-transcript-toggle">{open ? "Hide" : "Show"}</button>
      </div>
      {open && (
        <div className="lt-body" ref={body} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }} role="log" aria-live="polite">
          {note && <p className="lt-note">{note}</p>}
          {!lines.length && !interim && !note && <p className="lt-note" data-testid="live-transcript-empty">What is said appears here, with who said it and when.</p>}
          {lines.map((l) => (
            <div key={l.id} className="lt-line" data-testid="live-transcript-turn" data-speaker={l.speaker} data-source={l.source} data-member={l.memberId}>
              <span className={`lt-who${l.role === "moderator" ? " mod" : ""}${me && l.memberId === me ? " me" : ""}`}>{who(l)}<span className="lt-time" title={l.source === "live" ? "Heard live; the recording's transcription replaces it shortly" : "From the recording"}>{mmss(l.start)}</span></span>
              <span className="lt-text">{l.text}{extra?.(l)}</span>
            </div>
          ))}
          {interim && <div className="lt-line" data-testid="live-transcript-interim"><span className="lt-who me">You<span className="lt-time">now</span></span><span className="lt-text lt-now">{interim}…</span></div>}
        </div>
      )}
    </section>
  );
}
