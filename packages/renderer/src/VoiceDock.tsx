"use client";
import React from "react";
import { insertSpoken, voiceField, voiceLang, voiceProblem, OWN_MIC } from "./voiceDockCore";

/**
 * THE MICROPHONE ON ANY TEXT FIELD (2026-12-10) — mounted once per app, in the root layout.
 *
 * When a text field has the focus (voiceDockCore `voiceField`), a small microphone button sits at its lower right
 * corner. Press it and speak: the words go into the field at the caret, where they can be edited like anything
 * typed. Typing is untouched — the button adds a way in, it replaces nothing, and the field's own `onChange` is
 * what receives the words (the value is set the way a keystroke sets it, then an `input` event is sent), so
 * validation, limits and saving behave exactly as for typed text.
 *
 * HOW IT HEARS. The browser's own recogniser (Web Speech: Chrome, Edge, Safari) — interim words are shown beside
 * the button as they are heard, final words are inserted. Where the browser has none (Firefox), and the app gave a
 * `serverDictate` function, the button records instead (up to a minute) and the app's own speech-to-text turns the
 * clip into text. With neither, the button says what to do rather than failing silently.
 *
 * WHAT A PERSON SHOULD KNOW, AND IS TOLD. In most browsers the recogniser is a service of the browser's maker: the
 * audio goes there while the button is on. The button's title says so. Nothing is recorded by this component when
 * the recogniser is used, and nothing is sent anywhere until the button is pressed.
 *
 * OPTING OUT: `data-no-voice` on a field or any ancestor. `skip` names regions that have their own microphone with
 * their own rules (a survey question's dictation, which asks the respondent's consent).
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

type Field = HTMLInputElement | HTMLTextAreaElement;
export interface VoiceDockProps {
  /** a selector for regions the dock leaves alone (they have their own microphone) */
  skip?: string;
  /** the app's own speech-to-text for browsers without a recogniser: a recorded clip in, the text out (null: it could not) */
  serverDictate?: (clip: Blob, o: { language: string; durationMs: number }) => Promise<string | null>;
  /** longest clip recorded for `serverDictate`, in seconds */
  maxSeconds?: number;
}

/** set a field's text the way typing does, so a React-controlled field's onChange runs */
function typeInto(el: Field, value: string, caret: number): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  try { el.setSelectionRange(caret, caret); } catch { /* a field type without a selection */ }
}

export function VoiceDock({ skip, serverDictate, maxSeconds = 60 }: VoiceDockProps) {
  const [field, setField] = React.useState<Field | null>(null);
  const [box, setBox] = React.useState<{ top: number; right: number } | null>(null);
  const [state, setState] = React.useState<"idle" | "listening" | "recording" | "working">("idle");
  const [interim, setInterim] = React.useState("");
  const [problem, setProblem] = React.useState("");
  const rec = React.useRef<Recognizer | null>(null);
  const recorder = React.useRef<{ r: MediaRecorder; stream: MediaStream; chunks: Blob[]; at: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const target = React.useRef<Field | null>(null);
  const busy = state !== "idle";
  const stateRef = React.useRef(state); stateRef.current = state;

  const place = React.useCallback((el: Field | null) => {
    if (!el || !el.isConnected) { setBox(null); return; }
    const r = el.getBoundingClientRect();
    if (r.width < 60 || r.height < 18 || r.bottom < 0 || r.top > window.innerHeight) { setBox(null); return; }
    /* inside the field's lower right corner; a single-line field has it centred on the line */
    const size = 26, pad = 4;
    setBox({ top: Math.round(r.height <= 44 ? r.top + (r.height - size) / 2 : r.bottom - size - pad), right: Math.round(window.innerWidth - r.right + pad + (el instanceof HTMLTextAreaElement ? 12 : 0)) });
  }, []);

  React.useEffect(() => {
    const consider = (el: Element | null) => {
      if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !voiceField(el, skip)) return;
      /* the screen already has a microphone for this field: one is enough */
      const near = el.parentElement, outer = near?.parentElement;
      if (near?.querySelector(OWN_MIC) || (outer && outer.querySelectorAll("input, textarea").length <= 2 && outer.querySelector(OWN_MIC))) return;
      setField((cur) => { if (cur !== el) setProblem(""); return el; }); place(el);
    };
    const onFocus = (e: Event) => consider(e.target as Element | null);
    /* a field that had the focus before this mounted (autofocus), or is clicked while it already has it */
    consider(document.activeElement);
    const onBlur = (e: FocusEvent) => {
      /* while listening the field stays the target even if the focus moves; otherwise the button leaves with it */
      if (stateRef.current !== "idle") return;
      const next = e.relatedTarget as Element | null;
      if (next && next.closest?.("[data-voice-dock]")) return;
      setField((cur) => (cur === e.target ? null : cur));
    };
    const again = () => place(target.current ?? (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null));
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerup", onFocus);
    document.addEventListener("focusout", onBlur);
    window.addEventListener("scroll", again, true);
    window.addEventListener("resize", again);
    return () => { document.removeEventListener("focusin", onFocus); document.removeEventListener("pointerup", onFocus); document.removeEventListener("focusout", onBlur); window.removeEventListener("scroll", again, true); window.removeEventListener("resize", again); };
  }, [skip, place]);

  React.useEffect(() => { target.current = field; place(field); }, [field, place]);
  /* a field can grow while words arrive (an auto-sizing textarea): keep the button on its corner */
  React.useEffect(() => { if (!field || !busy) return; const t = setInterval(() => place(field), 400); return () => clearInterval(t); }, [field, busy, place]);

  const put = React.useCallback((words: string) => {
    const el = target.current;
    if (!el || !el.isConnected || !words.trim()) return;
    const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? el.value.length;
    const max = el.maxLength > 0 ? el.maxLength : null;
    const out = insertSpoken(el.value, words, start, end, max);
    if (out.value !== el.value) typeInto(el, out.value, out.caret);
  }, []);

  const stop = React.useCallback(() => {
    try { rec.current?.stop(); } catch { /* already stopped */ }
    const m = recorder.current;
    if (m) { clearTimeout(m.timer); if (m.r.state !== "inactive") m.r.stop(); }
  }, []);

  const listen = React.useCallback((Ctor: new () => Recognizer, el: Field) => {
    const r = new Ctor();
    r.lang = voiceLang(el.getAttribute("lang") ?? el.closest("[lang]")?.getAttribute("lang"), document.documentElement.lang, navigator.language);
    r.continuous = true; r.interimResults = true;
    r.onresult = (e) => {
      let fin = "", mid = "";
      for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; const t = res[0]?.transcript ?? ""; if (res.isFinal) fin += t; else mid += t; }
      setInterim(mid.trim());
      if (fin.trim()) put(fin);
    };
    r.onerror = (e) => { const msg = voiceProblem(e.error); if (msg) setProblem(msg); };
    r.onend = () => { rec.current = null; setInterim(""); setState("idle"); };
    rec.current = r;
    try { r.start(); setState("listening"); } catch { rec.current = null; setProblem(voiceProblem("")); }
  }, [put]);

  const record = React.useCallback(async (el: Field) => {
    if (!serverDictate || typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) { setProblem(voiceProblem("unsupported")); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported(m));
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      const at = Date.now();
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onstop = async () => {
        for (const t of stream.getTracks()) t.stop();
        recorder.current = null;
        const clip = new Blob(chunks, { type: r.mimeType || mime || "audio/webm" });
        if (!clip.size) { setState("idle"); setProblem(voiceProblem("no-speech")); return; }
        setState("working");
        try {
          const text = await serverDictate(clip, { language: voiceLang(el.getAttribute("lang"), document.documentElement.lang, navigator.language), durationMs: Date.now() - at });
          if (text && text.trim()) put(text); else setProblem(text === null ? "Your words could not be turned into text. Try again, or type instead." : voiceProblem("no-speech"));
        } catch { setProblem("Your words could not be turned into text. Try again, or type instead."); }
        setState("idle");
      };
      recorder.current = { r, stream, chunks, at, timer: setTimeout(() => { if (r.state !== "inactive") r.stop(); }, maxSeconds * 1000) };
      r.start();
      setState("recording");
    } catch (e) { setProblem(voiceProblem((e as Error).name || "")); }
  }, [serverDictate, maxSeconds, put]);

  const toggle = () => {
    if (busy) { stop(); return; }
    const el = target.current;
    if (!el) return;
    setProblem(""); setInterim("");
    const Ctor = recognizerCtor();
    if (Ctor) listen(Ctor, el); else void record(el);
  };

  /* Escape stops; so does the field leaving the page */
  React.useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") stop(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, stop]);
  React.useEffect(() => () => { try { rec.current?.abort(); } catch { /* */ } const m = recorder.current; if (m) { clearTimeout(m.timer); for (const t of m.stream.getTracks()) t.stop(); } }, []);

  if (!field || !box) return null;
  const on = state === "listening" || state === "recording";
  const label = state === "working" ? "Turning your words into text…" : on ? "Stop voice typing" : "Speak instead of typing";
  const hint = recognizerCtor() ? "Speak instead of typing. Your browser's speech service turns what you say into text; you can edit it afterwards." : serverDictate ? "Speak instead of typing. A short recording is turned into text; you can edit it afterwards." : "Voice typing needs Chrome, Edge or Safari.";
  const note = problem || (state === "working" ? "Turning your words into text…" : state === "recording" ? "Recording — press again when you have finished." : interim);
  return (
    <div data-voice-dock="" data-state={state} style={{ position: "fixed", top: box.top, right: box.right, zIndex: 2147483000, display: "flex", alignItems: "center", flexDirection: "row-reverse", gap: 6, pointerEvents: "none" }}>
      <button
        type="button" data-testid="voice-dock-button" aria-label={label} aria-pressed={on} title={on ? label : hint} disabled={state === "working"}
        /* the press must not take the focus from the field the words are going into */
        onMouseDown={(e) => e.preventDefault()} onClick={toggle}
        style={{ pointerEvents: "auto", width: 26, height: 26, borderRadius: 13, border: `1px solid ${on ? "#b42318" : "#c5cad3"}`, background: on ? "#b42318" : "#ffffff", color: on ? "#ffffff" : "#344054", cursor: state === "working" ? "progress" : "pointer", padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 2px rgba(16,24,40,.12)", opacity: state === "working" ? 0.6 : 1 }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {on ? <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" /> : <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" /></>}
        </svg>
      </button>
      {note && (
        <span role={problem ? "alert" : "status"} aria-live="polite" data-testid="voice-dock-note" style={{ pointerEvents: "none", maxWidth: 280, background: problem ? "#fef3f2" : "#101828", color: problem ? "#b42318" : "#ffffff", border: problem ? "1px solid #fda29b" : "none", borderRadius: 6, padding: "3px 8px", fontSize: 12, lineHeight: 1.35, fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif", whiteSpace: "normal" }}>{note}</span>
      )}
    </div>
  );
}
