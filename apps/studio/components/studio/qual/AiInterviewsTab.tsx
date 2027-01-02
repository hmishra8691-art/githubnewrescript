"use client";
import { CaptionPicker, CaptionUnder, useCaptions } from "./Captions";
import React from "react";
import {
  applySurveyActions, coerceSurveyActions, buildModeratorPlan, estimateInterviewCostUsd, fakeModeratorReply, finishTurn, launchProblems, moderationOf, prepareTurn, startInterview, guideAdherence,
  type ModeratorPlan, type ModeratorState,
} from "@rescript/engine";
import { AI_PROBING_DEPTHS, interviewFormatOf, modesForFormat, type AiModeration } from "@rescript/schema";
import { useStudio } from "../store";
import { transcriptCsv, transcriptText } from "@/lib/aiInterviews/view";
import { AiApiError, httpAiInterviewApi, sandboxAiInterviewApi, type AiInterviewApi, type AiView, type InterviewDetail, type ObserverNote } from "./aiInterviewApi";
import type { QualApi, WorkspaceView } from "./qualApi";
import { AiInterviewLanguages, VoiceStats } from "./AiInterviewLanguages";
import { translatePacks } from "@/lib/aiInterviews/translatePacks";
import { languagesNeedingPacks, nativeLanguageName, type TurnTranscriptInfo } from "@rescript/engine";
import { PanelChip, entryFor, usePanelEntries } from "./PanelChip";

/**
 * RESEARCH TOOLS → QUALITATIVE → AI INTERVIEWS (2026-10-22).
 *
 *   Setup       the interview guide run by an AI moderator: modes (text / voice / voice + camera), minutes,
 *               turns, probing depth (overall and per question), objectives to cover, languages, screener,
 *               quotas, persona, the thank-you / incentive / redirect, the AI cost cap — written to the
 *               definition through the same engine action Intelligent Mode uses (configure_ai_interviews)
 *   Simulate    talk to the moderator here, as a participant — the engine with the stand-in model, no AI
 *               cost, nothing stored or counted ("Open test link" runs the real one, not counted)
 *   Launch      a snapshot of the guide becomes a public link (refused without consent text)
 *   Live view   interviews as they arrive: status, flags (distress, abuse, manipulation, low quality,
 *               AI-written-looking, speeders), quotas, AI spend; a live transcript with the moderator's
 *               reasons; end or exclude an interview. Finished transcripts land in Transcripts / Coding.
 */

type Busy = (label: string, fn: () => Promise<unknown>) => Promise<unknown>;
const STATUS_BADGE: Record<string, string> = { in_progress: "info", completed: "success", screened_out: "neutral", abandoned: "warning", flagged: "error", ended: "neutral" };
const STATUS_WORD: Record<string, string> = { in_progress: "In progress", completed: "Completed", screened_out: "Screened out", abandoned: "Abandoned", flagged: "Flagged", ended: "Ended by you" };
const FLAG_WORD: Record<string, string> = { distress: "Distress", abuse: "Abuse", manipulation: "Tried to steer the AI", low_quality: "Low quality", ai_generated: "Looks AI-written", speeder: "Speeder", pii_shared: "Shared contact details", off_topic: "Off topic", ended_early: "Stopped early", provider_fallback: "Scripted fallback", cost_cap: "AI cap reached", turn_cap: "Turn cap", over_time: "Over time", realtime_unchecked: "Realtime words failed a check" };

export function AiInterviewsTab({ qualApi, setWs, setNote }: { qualApi: QualApi; setWs: (w: WorkspaceView) => void; setNote: (n: string) => void }) {
  const s = useStudio();
  const defRef = React.useRef(s.def);
  defRef.current = s.def;
  const api = React.useMemo<AiInterviewApi>(() => (s.surveyDbId === "sandbox" ? sandboxAiInterviewApi(() => defRef.current) : httpAiInterviewApi(s.surveyDbId)), [s.surveyDbId]);
  const [view, setView] = React.useState<AiView | null>(null);
  const [error, setError] = React.useState<{ text: string; status?: number; blocking?: string[] } | null>(null);
  const [busyLabel, setBusyLabel] = React.useState<string | null>(null);
  /* G3: an alert's link opens the interview it is about (?interview=<id>) */
  const [open, setOpen] = React.useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("interview")));
  const imported = React.useRef<Set<string>>(new Set());

  const busy: Busy = React.useCallback(async (label, fn) => {
    setBusyLabel(label); setError(null);
    try { return await fn(); }
    catch (e) { const err = e as AiApiError & { blocking?: string[] }; setError({ text: err.message, status: err.status }); return undefined; }
    finally { setBusyLabel(null); }
  }, []);

  const refresh = React.useCallback(async () => {
    try {
      const v = await api.load();
      setView(v);
      /* the sandbox's finished interviews join its in-page coding workspace (a saved project's are written to its tables by the runtime) */
      if (api.sandbox && v.transcripts?.length) {
        for (const t of v.transcripts) {
          if (imported.current.has(t.id)) continue;
          imported.current.add(t.id);
          const r = await qualApi.importText({ text: transcriptText(t.transcript.segments), title: t.title }).catch(() => null);
          if (r) { setWs(r.ws); setNote(`“${t.title}” was added to Transcripts for coding.`); }
        }
      }
    } catch (e) { const err = e as AiApiError; setError({ text: err.message, status: err.status }); }
  }, [api, qualApi, setWs, setNote]);

  React.useEffect(() => { void refresh(); }, [refresh]);
  /* the live view polls while a study is live (every 5 s; paused when the tab is hidden) */
  React.useEffect(() => {
    if (!view?.study || view.study.status === "closed") return;
    const t = setInterval(() => { if (typeof document === "undefined" || document.visibilityState === "visible") void refresh(); }, 5000);
    return () => clearInterval(t);
  }, [view?.study?.id, view?.study?.status, refresh]);

  const q = s.def.qualStudy;
  if (!q) return <div className="empty" data-testid="ai-no-guide"><p><b>No interview guide yet.</b></p><p className="ql-muted">Create one first (Guide tab, or ask Intelligent Mode: “Create a 30-minute interview guide about…”). Then ask “Run this guide as AI voice interviews with 50 people in Hindi and English, 20 minutes, deep probing” — or set it up here.</p></div>;
  if (q.kind !== "interview") return <div className="alert info" data-testid="ai-focus-group">AI-moderated interviews are one-to-one. This guide is a focus-group discussion guide — run groups with a human moderator and record them in Sessions, or make an interview guide for AI interviews.</div>;

  return (
    <div data-testid="ai-interviews" data-sandbox={api.sandbox ? "1" : "0"}>
      <p className="ql-muted">An AI moderator runs this guide with each participant, one at a time, from a link — by text, voice or voice with camera, in their language — asking follow-up questions for depth. You watch interviews arrive and code the transcripts here. It is not a video call: live human-moderated sessions and multi-party video conferencing are not part of Rescript.</p>
      {busyLabel && <span className="chip" data-testid="ai-busy">{busyLabel}…</span>}
      {error && <div className={`alert ${error.status === 403 ? "warning" : "error"}`} data-testid="ai-tab-error" data-status={error.status ?? ""}>{error.text}</div>}
      <Setup realtime={view?.realtime} />
      <AiInterviewLanguages api={api} view={view} busy={busy} onView={setView} />
      <Checks view={view} api={api} busy={busy} onView={setView} />
      <Simulator />
      {view?.study && <Live view={view} api={api} busy={busy} refresh={refresh} open={open} setOpen={setOpen} />}
    </div>
  );
}

/* ------------------------------------------------------------ setup */

function Setup({ realtime }: { realtime?: { available: boolean; reason?: string } }) {
  const s = useStudio();
  const q = s.def.qualStudy!;
  const cfg = moderationOf(q);
  const questions = q.sections.flatMap((sec) => sec.questions.map((x) => ({ ...x, section: sec.title, closing: sec.kind === "closing" })));
  const [form, setForm] = React.useState(() => toForm(cfg, !!q.aiModeration));
  const [err, setErr] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  React.useEffect(() => { setForm(toForm(moderationOf(s.def.qualStudy!), !!s.def.qualStudy?.aiModeration)); }, [s.def.qualStudy?.aiModeration]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    setErr(null); setSaved(null);
    const f = fromForm(form, questions.map((x) => x.id));
    if (!f.ok) { setErr(f.error); return; }
    const c = coerceSurveyActions([f.action]);
    if (c.rejected.length) { setErr(c.rejected.map((r) => r.reason).join(" ")); return; }
    const r = applySurveyActions(s.def, c.actions);
    if (r.errors.length) { setErr(r.errors.join(" ")); return; }
    s.labelNextEdit("AI interview settings");
    s.update((d) => { d.qualStudy = r.def.qualStudy; });
    setSaved(r.results[0]?.description ?? "Saved.");
  };
  const set = (k: keyof FormState, v: unknown) => setForm({ ...form, [k]: v } as FormState);
  return (
    <div className="card ql-section" data-testid="ai-setup" data-configured={q.aiModeration ? "1" : "0"}>
      <div className="eyebrow">Setup {q.aiModeration ? "" : "— not configured yet"}</div>
      {/* 2026-11-08: the interview format first — the modes follow it (video stays a separate choice) */}
      <div className="ql-row" data-testid="ai-setup-format" role="radiogroup" aria-label="Interview format">
        <span>Format</span>
        {([["voice", "Voice interview — a spoken conversation"], ["chat", "Chat interview — a chat link; typed answers, microphone to dictate"], ["hybrid", "Hybrid — speak or type, switching at any time"]] as const).map(([v, label]) => (
          <label key={v} className="chip"><input type="radio" name="ai-format" data-testid={`ai-setup-format-${v}`} checked={form.format === v} onChange={() => setForm({ ...form, format: v, modes: modesForFormat(v, form.modes), voiceStyles: v !== "chat" && !form.voiceStyles.includes("conversation") ? ["conversation", ...form.voiceStyles] : form.voiceStyles })} /> {label}</label>
        ))}
      </div>
      <div className="ql-row">
        <span>Modes</span>
        {(["text", "voice", "video"] as const).map((m) => <label key={m} className="chip"><input type="checkbox" data-testid={`ai-setup-mode-${m}`} checked={form.modes.includes(m)} onChange={(e) => { const modes = e.target.checked ? [...form.modes, m] : form.modes.filter((x) => x !== m); setForm({ ...form, modes, format: modes.length ? interviewFormatOf({ modes }) : form.format }); }} /> {m === "video" ? "voice + camera" : m}</label>)}
      </div>
      {/* G1: how a voice interview talks — participants choose among the styles ticked here */}
      {form.modes.includes("voice") && (
        <div className="ql-row" data-testid="ai-setup-voice-styles">
          <span>Voice</span>
          {([["turn_based", "tap to talk (check the words, then send)"], ["conversation", "hands-free conversation (interruptible)"], ["realtime", "realtime, low latency"]] as const).map(([v, label]) => (
            <label key={v} className="chip" title={v === "realtime" ? (realtime?.available ? "speech-to-speech through the realtime provider: its words are checked AFTER they are spoken (flagged; the scripted turn follows as a correction)" : `not available: ${realtime?.reason ?? "no realtime provider configured (AI_REALTIME_*)"}`) : undefined}>
              <input type="checkbox" data-testid={`ai-setup-voice-${v}`} disabled={v === "realtime" && !realtime?.available && !form.voiceStyles.includes("realtime")} checked={form.voiceStyles.includes(v)} onChange={(e) => set("voiceStyles", e.target.checked ? [...form.voiceStyles, v] : form.voiceStyles.filter((x) => x !== v))} /> {label}
            </label>
          ))}
          {!realtime?.available && <span className="ql-muted" data-testid="ai-setup-realtime-off">Realtime is off on this installation: {realtime?.reason ?? "no realtime provider configured (AI_REALTIME_*)"}.</span>}
        </div>
      )}
      <div className="ql-grid">
        <label className="f"><span>Minutes (target)</span><input className="input" type="number" min={3} max={120} data-testid="ai-setup-minutes" value={form.minutes} onChange={(e) => set("minutes", e.target.value)} placeholder={String(q.durationMinutes ?? 20)} /></label>
        <label className="f"><span>Max moderator turns</span><input className="input" type="number" min={4} max={200} value={form.maxTurns} onChange={(e) => set("maxTurns", e.target.value)} /></label>
        <label className="f"><span>Probing</span><select className="select" data-testid="ai-setup-probing" value={form.probing} onChange={(e) => set("probing", e.target.value)}>{AI_PROBING_DEPTHS.map((d) => <option key={d} value={d}>{d === "none" ? "none — ask and move on" : d === "light" ? "light — 1 follow-up when thin" : "deep — up to 3 follow-ups"}</option>)}</select></label>
        <label className="f"><span>Max follow-ups per question</span><select className="select" data-testid="ai-setup-max-followups" value={form.maxFollowUps} onChange={(e) => set("maxFollowUps", e.target.value)}><option value="">the probing depth's default</option>{[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={String(n)}>{n}</option>)}</select></label>
        <label className="f"><span>Pauses (voice)</span><select className="select" data-testid="ai-setup-patience" value={form.patience} onChange={(e) => set("patience", e.target.value)}><option value="quick">quick — short thinking windows</option><option value="balanced">balanced</option><option value="patient">patient — long thinking windows</option></select></label>
        <label className="f"><span>Shortest pause before replying (voice)</span><select className="select" data-testid="ai-setup-min-pause" value={form.minPause} onChange={(e) => set("minPause", e.target.value)}><option value="">the moderator's judgement</option>{["1.5", "2", "3", "4", "5", "6", "8"].map((n) => <option key={n} value={n}>{n} seconds of silence</option>)}</select></label>
        <label className="f"><span>Spoken language</span><select className="select" data-testid="ai-setup-spoken-language" value={form.spokenLanguage} onChange={(e) => set("spokenLanguage", e.target.value)}><option value="interview">the interview's language</option><option value="detect">detect it — respondents may answer in any language</option></select></label>
        <label className="f"><span>English translation of answers</span><select className="select" data-testid="ai-setup-english" value={form.english} onChange={(e) => set("english", e.target.value)}><option value="live">shown to the respondent and kept</option><option value="record">kept for the team only</option><option value="off">none</option></select></label>
        <label className="f"><span>Unexpected topics</span><select className="select" data-testid="ai-setup-explore" value={form.explore ? "yes" : "no"} onChange={(e) => set("explore", e.target.value === "yes")}><option value="yes">may explore them briefly</option><option value="no">stay within the guide</option></select></label>
        <label className="f"><span>Interviews wanted</span><input className="input" type="number" min={1} data-testid="ai-setup-target" value={form.target} onChange={(e) => set("target", e.target.value)} /></label>
        <label className="f"><span>Languages (blank = the participant's own)</span><input className="input" data-testid="ai-setup-languages" value={form.languages} onChange={(e) => set("languages", e.target.value)} placeholder="en, hi" /></label>
        <label className="f"><span>Moderator name</span><input className="input" value={form.persona} onChange={(e) => set("persona", e.target.value)} /></label>
        <label className="f"><span>Tone</span><select className="select" value={form.tone} onChange={(e) => set("tone", e.target.value)}>{["warm", "neutral", "professional", "casual"].map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className="f"><span>AI cap per interview (USD)</span><input className="input" type="number" step="0.1" min={0.1} max={50} value={form.cap} onChange={(e) => set("cap", e.target.value)} /></label>
        <label className="f"><span>Recording (voice / video)</span><select className="select" value={form.recording} onChange={(e) => set("recording", e.target.value)}><option value="optional">optional for the participant</option><option value="required">required to take part</option></select></label>
      </div>
      <label className="f"><span>Thank-you message</span><input className="input" value={form.thanks} onChange={(e) => set("thanks", e.target.value)} /></label>
      <div className="ql-grid">
        <label className="f"><span>Incentive (shown before and after)</span><input className="input" value={form.incentive} onChange={(e) => set("incentive", e.target.value)} /></label>
        <label className="f"><span>Redirect when done (https; {"{{pid}}"} = the panel id)</span><input className="input" value={form.redirect} onChange={(e) => set("redirect", e.target.value)} placeholder="https://panel.example.com/complete?pid={{pid}}" /></label>
      </div>
      <details><summary>Probing per question</summary>
        {questions.filter((x) => !x.closing).map((x) => <div key={x.id} className="ql-row"><span className="ql-muted" style={{ minWidth: 60 }}>{x.id}</span><span style={{ flex: 1 }}>{x.text}</span><select className="select small" data-testid="ai-setup-question-probing" data-question={x.id} value={form.perQuestion[x.id] ?? ""} onChange={(e) => set("perQuestion", { ...form.perQuestion, [x.id]: e.target.value })}><option value="">default</option>{AI_PROBING_DEPTHS.map((d) => <option key={d}>{d}</option>)}<option value="ladder:2">deep + ladder (2 rungs)</option><option value="ladder:3">deep + ladder (3 rungs)</option></select></div>)}
        <p className="ql-muted">Laddering asks why what the participant said matters to them, rung by rung, until they name a personal value (a feeling, security, family, a life goal) or the rungs are used.</p>
      </details>
      <div className="ql-grid">
        <label className="f"><span>Exhausted topics</span><select className="select" data-testid="ai-setup-exhausted" value={form.exhausted ? "stop" : "keep"} onChange={(e) => set("exhausted", e.target.value === "stop")}><option value="stop">stop probing when answers bring nothing new</option><option value="keep">probe up to the follow-up cap</option></select></label>
        <label className="f"><span>Section timing</span><select className="select" data-testid="ai-setup-section-timing" value={form.sectionTiming ? "on" : "off"} onChange={(e) => set("sectionTiming", e.target.value === "on")}><option value="on">keep each section to its minutes (the guide's, or a share)</option><option value="off">only the interview's total time</option></select></label>
      </div>
      <details><summary>Screener and quotas</summary>
        <p className="ql-muted">One question per block: the question on the first line, then one answer per line as “answer =&gt; segment”; end an answer with “ (screen out)” to turn that answer away. Quotas: “segment: number” per line.</p>
        <textarea className="ta" rows={5} data-testid="ai-setup-screener" value={form.screener} onChange={(e) => set("screener", e.target.value)} placeholder={"Who pays the household broadband bill?\nI do => Payers\nSomeone else (screen out)"} />
        <textarea className="ta" rows={2} data-testid="ai-setup-quotas" value={form.quotas} onChange={(e) => set("quotas", e.target.value)} placeholder={"Payers: 30"} />
      </details>
      <details><summary>Objectives to cover</summary>
        <p className="ql-muted">One per line; blank = the guide's objectives ({q.objectives.length}).</p>
        <textarea className="ta" rows={3} value={form.objectives} onChange={(e) => set("objectives", e.target.value)} />
      </details>
      <div className="ql-row">
        <button type="button" className="btn primary small" data-testid="ai-setup-save" onClick={save} disabled={!form.modes.length}>{q.aiModeration ? "Save AI interview settings" : "Set up AI interviews"}</button>
        <span className="ql-muted">Stimuli (images, video, concept text) and anything else can be set in Intelligent Mode: “show Concept A as this image https://… in the concept section”.</span>
      </div>
      {err && <div className="alert error" data-testid="ai-setup-error">{err}</div>}
      {saved && <div className="alert success" data-testid="ai-setup-saved">{saved}</div>}
    </div>
  );
}

/**
 * 2027-01-01 — under a respondent's own words: the language they are in and how that is known, the English reading
 * (a reading, never the transcript) or why there is none, and anything the speech-to-text service could not read.
 */
function TranscriptUnder({ info }: { info: TurnTranscriptInfo }) {
  const how = info.languageFrom === "detected" ? "detected by speech-to-text" : info.languageFrom === "chosen" ? "chosen by the respondent" : "the interview's language";
  return (
    <div data-testid="ai-turn-transcript" data-language={info.language ?? ""} data-english-status={info.englishStatus}>
      {info.english && <div className="ql-muted" data-testid="ai-turn-english" lang="en"><b>English:</b> {info.english}</div>}
      <div className="ql-muted">
        {info.source === "speech" ? "spoken" : "typed"}{info.language ? ` in ${nativeLanguageName(info.language)} (${info.language}) — ${how}` : ""}
        {info.corrected ? " · corrected by the respondent before sending" : ""}
        {info.englishStatus === "failed" ? <> · <span className="badge warning" data-testid="ai-turn-english-failed">English translation not made</span></> : null}
        {info.unreadPieces ? <> · <span className="badge warning" data-testid="ai-turn-unread">{info.unreadPieces} piece{info.unreadPieces === 1 ? "" : "s"} of speech could not be read{" — listen to the recording if there is one"}</span></> : null}
      </div>
    </div>
  );
}

interface FormState { minPause: string; spokenLanguage: string; english: string; format: "voice" | "chat" | "hybrid"; maxFollowUps: string; patience: string; explore: boolean; voiceStyles: ("turn_based" | "conversation" | "realtime")[]; modes: ("text" | "voice" | "video")[]; minutes: string; maxTurns: string; probing: string; target: string; languages: string; persona: string; tone: string; cap: string; recording: string; thanks: string; incentive: string; redirect: string; perQuestion: Record<string, string>; screener: string; quotas: string; objectives: string; exhausted: boolean; sectionTiming: boolean }
function toForm(c: AiModeration, configured: boolean): FormState {
  return {
    format: configured ? interviewFormatOf(c) : "chat", maxFollowUps: c.maxFollowUps !== undefined ? String(c.maxFollowUps) : "", patience: c.patience ?? "balanced", minPause: c.minPauseSeconds ? String(c.minPauseSeconds) : "", spokenLanguage: c.spokenLanguage ?? "interview", english: c.englishTranslation ?? "live", explore: c.exploreBeyondGuide !== false,
    voiceStyles: c.voiceStyles?.length ? [...c.voiceStyles] : ["turn_based", "conversation"],
    modes: configured ? c.modes : ["text"], minutes: c.targetMinutes ? String(c.targetMinutes) : "", maxTurns: String(c.maxTurns), probing: c.defaultProbing, target: c.targetCompletes ? String(c.targetCompletes) : "",
    languages: c.languages.join(", "), persona: c.persona.name, tone: c.persona.tone, cap: String(c.costCapUsd), recording: c.recordingConsent, thanks: c.thankYouMessage ?? "", incentive: c.incentive ?? "", redirect: c.redirectUrl ?? "",
    perQuestion: Object.fromEntries(c.probing.map((r) => [r.questionId, r.ladder ? `ladder:${r.ladder}` : r.depth])),
    exhausted: c.stopWhenExhausted !== false, sectionTiming: c.sectionTiming !== false,
    screener: c.screener.map((sq) => [sq.text, ...sq.options.map((o) => `${o.label}${o.segment ? ` => ${o.segment}` : ""}${o.qualifies ? "" : " (screen out)"}`)].join("\n")).join("\n\n"),
    quotas: c.quotas.map((x) => `${x.segment}: ${x.target}`).join("\n"), objectives: c.objectives.join("\n"),
  };
}
function fromForm(f: FormState, questionIds: string[]): { ok: true; action: Record<string, unknown> } | { ok: false; error: string } {
  const num = (v: string) => (v.trim() ? Number(v) : undefined);
  const screener = f.screener.split(/\n\s*\n/).map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean)).filter((b) => b.length).map(([text, ...opts]) => ({
    text, options: opts.map((o) => { const out = /\(screen out\)\s*$/i.test(o); const [label, segment] = o.replace(/\(screen out\)\s*$/i, "").split("=>").map((x) => x.trim()); return { label, qualifies: !out, ...(segment ? { segment } : {}) }; }),
  }));
  if (screener.some((q) => q.options.length < 2)) return { ok: false, error: "Each screener question needs at least two answers, one per line." };
  const quotas = f.quotas.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(.+?)\s*:\s*(\d+)$/); return m ? { segment: m[1], target: Number(m[2]) } : null; });
  if (quotas.some((x) => !x)) return { ok: false, error: "Quotas are “segment: number”, one per line." };
  const perQuestion = Object.entries(f.perQuestion).filter(([id, d]) => d && questionIds.includes(id)).map(([question, depth]) => (depth.startsWith("ladder:") ? { question, depth: "deep", ladder: Number(depth.slice(7)) } : { question, depth }));
  return { ok: true, action: {
    op: "configure_ai_interviews", enabled: true, format: f.format, maxFollowUps: num(f.maxFollowUps) ?? null, exploreBeyondGuide: f.explore, patience: f.patience, minPauseSeconds: num(f.minPause) ?? null, spokenLanguage: f.spokenLanguage, englishTranslation: f.english, stopWhenExhausted: f.exhausted, sectionTiming: f.sectionTiming, modes: f.modes, targetMinutes: num(f.minutes) ?? null, maxTurns: num(f.maxTurns), defaultProbing: f.probing,
    resetProbing: true, ...(perQuestion.length ? { probing: perQuestion } : {}), languages: f.languages.split(/[,\s]+/).filter(Boolean), targetCompletes: num(f.target) ?? null,
    persona: { name: f.persona || "Alex", tone: f.tone }, costCapUsd: num(f.cap), recordingConsent: f.recording,
    ...(f.modes.includes("voice") && f.voiceStyles.length ? { voiceStyles: f.voiceStyles } : {}),
    thankYouMessage: f.thanks.trim() || null, incentive: f.incentive.trim() || null, redirectUrl: f.redirect.trim() || null,
    screener, quotas, objectives: f.objectives.split("\n").map((x) => x.trim()).filter(Boolean),
  } };
}

/* ------------------------------------------------------------ launch checks and the link */

function Checks({ view, api, busy, onView }: { view: AiView | null; api: AiInterviewApi; busy: Busy; onView: (v: AiView) => void }) {
  const s = useStudio();
  const q = s.def.qualStudy!;
  const check = launchProblems(q, { guideLanguage: s.def.localization?.sourceLanguage });
  const est = q.aiModeration ? estimateInterviewCostUsd(buildModeratorPlan(q)) : null;
  const st = view?.study;
  const canManage = view?.can?.manage !== false;
  const launch = (relaunch: boolean) => busy(relaunch ? "Relaunching" : "Launching", async () => {
    /* G1: at launch, the study languages' wording (fallback questions, consent, page labels) is translated first and travels with the snapshot */
    const guideLanguage = (s.def.localization?.sourceLanguage ?? "en").toLowerCase().split("-")[0];
    const need = languagesNeedingPacks(q, guideLanguage);
    let translations: Awaited<ReturnType<typeof translatePacks>>["packs"] | undefined;
    if (need.length) {
      const r = await translatePacks(q, need, { guideLanguage, surveyId: s.surveyDbId, title: q.title });
      if (Object.keys(r.packs).length) {
        translations = r.packs;
        s.labelNextEdit("AI interview wording");
        s.update((d) => { if (d.qualStudy?.aiModeration) d.qualStudy.aiModeration.translations = { ...(d.qualStudy.aiModeration.translations ?? {}), ...r.packs }; });
      }
    }
    const v = await api.launch({ relaunch, ...(translations ? { translations } : {}) }); onView(v);
  });
  return (
    <div className="card ql-section" data-testid="ai-launch">
      <div className="eyebrow">Launch</div>
      {check.blocking.length > 0 && <div className="alert warning" data-testid="ai-blocking"><b>Before launch</b><ul className="ql-list">{check.blocking.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
      {check.warnings.length > 0 && <div className="alert info" data-testid="ai-warnings"><ul className="ql-list">{check.warnings.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
      {est !== null && <p className="ql-muted" data-testid="ai-estimate">Estimated AI cost: about ${est.toFixed(2)} per interview (one model call per answer, the guide cached), charged to this project; capped at ${moderationOf(q).costCapUsd} per interview.</p>}
      {view && !view.available && <div className="alert warning" data-testid="ai-unavailable">{view.note}</div>}
      {!st && <button type="button" className="btn primary small" data-testid="ai-launch-btn" disabled={!!check.blocking.length || !canManage || (view ? !view.available : true)} onClick={() => launch(false)}>Launch — create the participant link</button>}
      {st && (
        <div data-testid="ai-study" data-status={st.status}>
          <div className="ql-row"><b>{st.title}</b><span className={`badge ${st.status === "live" ? "success" : st.status === "paused" ? "warning" : "neutral"}`}>{st.status}</span><span className="ql-muted">AI spend ${st.spentUsd.toFixed(2)}{st.budgetUsd ? ` of $${st.budgetUsd}` : ""}</span></div>
          <div className="ql-row"><span>Participant link</span><input className="input" readOnly value={st.link} data-testid="ai-link" onFocus={(e) => e.currentTarget.select()} style={{ flex: 1 }} /><button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(st.link)}>Copy</button></div>
          <div className="ql-row"><span>Test as respondent</span><a className="btn small" href={st.testLink} target="_blank" rel="noopener noreferrer" data-testid="ai-test-link">Open test link</a><span className="ql-muted">uses the real AI provider; test interviews are labelled, never counted and never coded</span></div>
          {canManage && <div className="ql-row">
            {st.status === "live" && <button type="button" className="btn small" data-testid="ai-pause" onClick={() => busy("Pausing", async () => onView(await api.status("pause")))}>Pause</button>}
            {st.status === "paused" && <button type="button" className="btn small" data-testid="ai-resume" onClick={() => busy("Resuming", async () => onView(await api.status("resume")))}>Resume</button>}
            {st.status !== "closed" && <button type="button" className="btn small danger" data-testid="ai-close" onClick={() => { if (window.confirm("Close the study? The link stops taking participants; interviews in progress can finish.")) void busy("Closing", async () => onView(await api.status("close"))); }}>Close</button>}
            {!check.blocking.length && <button type="button" className="btn small" data-testid="ai-relaunch" onClick={() => { if (window.confirm("Relaunch with the current guide? A new link is made; the running study is closed (its interviews are kept).")) void launch(true); }}>Relaunch with the current guide</button>}
          </div>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the in-page simulator */

function Simulator() {
  const s = useStudio();
  const q = s.def.qualStudy!;
  const plan = React.useMemo<ModeratorPlan | null>(() => (q.aiModeration ? buildModeratorPlan(q, { guideLanguage: s.def.localization?.sourceLanguage }) : null), [q, s.def.localization?.sourceLanguage]);
  const [state, setState] = React.useState<ModeratorState | null>(null);
  const [turns, setTurns] = React.useState<{ who: "moderator" | "you"; text: string; why?: string }[]>([]);
  const [text, setText] = React.useState("");
  if (!plan) return null;
  const run = (p: ReturnType<typeof prepareTurn>) => {
    const now = Date.now();
    const out = p.kind === "final" ? { state: p.state, reply: p.reply } : finishTurn(plan, p, fakeModeratorReply(plan, p), { now });
    setState(out.state);
    setTurns((cur) => [...cur, { who: "moderator", text: out.reply.say, why: `${out.reply.decision.intent} · ${out.reply.decision.source} · ${out.reply.decision.reason}` }]);
  };
  const begin = () => { setTurns([]); run(startInterview(plan, { now: Date.now(), language: plan.guideLanguage })); };
  const answer = (kind: "answer" | "stop") => {
    if (!state) return;
    if (kind === "answer") setTurns((cur) => [...cur, { who: "you", text }]);
    run(prepareTurn(plan, state, kind === "answer" ? { kind, text } : { kind }, { now: Date.now() }));
    setText("");
  };
  return (
    <div className="card ql-section" data-testid="ai-sim">
      <div className="eyebrow">Simulate — talk to the moderator as a participant (stand-in AI, no cost, nothing stored)</div>
      {!state ? <button type="button" className="btn small" data-testid="ai-sim-start" onClick={begin}>Start a simulated interview</button> : (
        <>
          <div className="ai-sim-log">{turns.map((t, i) => <div key={i} className="ql-row" data-testid={`ai-sim-${t.who}`}><b style={{ minWidth: 80 }}>{t.who === "moderator" ? plan.persona.name : "You"}</b><span style={{ flex: 1 }}>{t.text}{t.why && <span className="ql-muted" title="why the moderator said this"> — {t.why}</span>}</span></div>)}</div>
          {state.phase !== "done" ? <div className="ql-row"><input className="input" style={{ flex: 1 }} data-testid="ai-sim-input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) answer("answer"); }} placeholder="Answer as a participant would…" /><button type="button" className="btn small primary" data-testid="ai-sim-send" disabled={!text.trim()} onClick={() => answer("answer")}>Send</button><button type="button" className="btn small" onClick={() => answer("stop")}>Stop</button></div>
            : <div className="ql-row"><span className="badge success" data-testid="ai-sim-done">Finished</span><span className="ql-muted">covered {state.covered.length} of {plan.objectives.length} objectives · {state.turns} moderator turns · guide adherence {guideAdherence(plan, state).score}%{state.ladders?.length ? ` · ${state.ladders.length} laddered` : ""}{state.exhausted?.length ? ` · ${state.exhausted.length} topics exhausted` : ""}{state.flags.length ? ` · flags: ${state.flags.map((f) => f.kind).join(", ")}` : ""}</span><button type="button" className="btn small" onClick={begin}>Again</button></div>}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the live view */

function Live({ view, api, busy, refresh, open, setOpen }: { view: AiView; api: AiInterviewApi; busy: Busy; refresh: () => Promise<void>; open: string | null; setOpen: (id: string | null) => void }) {
  const c = view.counts;
  /* G3: the panel each participant came from, their panel id and the outcome sent back */
  const panelEntries = usePanelEntries();
  const real = view.interviews.filter((x) => !x.isTest);
  const tests = view.interviews.filter((x) => x.isTest);
  return (
    <div className="card ql-section" data-testid="ai-live">
      <div className="eyebrow">Interviews</div>
      {c && <div className="ql-row" data-testid="ai-counts">
        <span className="badge success" data-testid="ai-count-completed">{c.completed}{view.target ? ` of ${view.target}` : ""} completed</span>
        <span className="badge info" data-testid="ai-count-progress">{c.inProgress} in progress</span>
        <span className="badge neutral">{c.screenedOut} screened out</span>
        <span className="badge warning">{c.abandoned} abandoned</span>
        {c.flagged > 0 && <span className="badge error" data-testid="ai-count-flagged">{c.flagged} flagged</span>}
        {c.alerts > 0 && <span className="badge error" data-testid="ai-alerts">⚠ {c.alerts} need attention</span>}
        {c.excluded > 0 && <span className="badge neutral">{c.excluded} excluded</span>}
        {c.tests > 0 && <span className="chip">{c.tests} test</span>}
      </div>}
      {view.quotas.length > 0 && <div className="ql-row" data-testid="ai-quotas">{view.quotas.map((q) => <span key={q.segment} className="chip" data-testid="ai-quota" data-segment={q.segment}>{q.segment}: {q.completed}/{q.target}{q.inProgress ? ` (+${q.inProgress} in progress)` : ""}</span>)}</div>}
      {!view.interviews.length && <div className="empty">No interviews yet — share the link.</div>}
      {view.interviews.length > 0 && (
        <div className="table-wrap"><table className="grid" data-testid="ai-table"><thead><tr><th>Participant</th><th>Segment</th><th>Mode</th><th>Status</th><th>Flags</th><th title="How closely the interview kept to the guide: steps asked (60%) and objectives covered (40%)">Guide</th><th>Turns</th><th>Minutes</th><th>AI $</th><th /></tr></thead><tbody>
          {[...real, ...tests].map((x) => (
            <tr key={x.id} data-testid="ai-row" data-status={x.status} data-participant={x.participant} data-test={x.isTest ? "1" : "0"} data-excluded={x.excluded ? "1" : "0"}>
              <td>{x.participant}{x.isTest ? " (test)" : ""}<PanelChip e={entryFor(panelEntries, x.id)} /></td><td>{x.segment ?? ""}</td><td>{x.mode}{x.language ? ` · ${x.language}` : ""} <VoiceStats v={x.voice} /></td>
              <td><span className={`badge ${STATUS_BADGE[x.status] ?? "neutral"}`}>{STATUS_WORD[x.status] ?? x.status}</span>{x.excluded && <span className="badge neutral">Excluded</span>}</td>
              <td>{x.flags.filter((f) => f.kind !== "provider_fallback").map((f, i) => <span key={i} className={`badge ${f.severity === "alert" ? "error" : f.severity === "warning" ? "warning" : "neutral"}`} title={f.note} data-testid="ai-flag" data-kind={f.kind}>{FLAG_WORD[f.kind] ?? f.kind}</span>)}</td>
              <td data-testid="ai-adherence">{x.adherence ? <span title={`${x.adherence.stepsAsked} of ${x.adherence.steps} guide steps asked${x.adherence.missed ? `, ${x.adherence.missed} missed` : ""}${x.adherence.ladders ? ` · ${x.adherence.ladders} laddered` : ""}${x.adherence.exhausted ? ` · ${x.adherence.exhausted} topics exhausted` : ""}${x.adherence.sectionsOver ? ` · ${x.adherence.sectionsOver} sections over time` : ""}`}>{Math.round(x.adherence.score)}%</span> : "—"}</td>
              <td>{x.turns}</td><td>{x.minutes}</td><td>{x.costUsd.toFixed(3)}</td>
              <td><button type="button" className="btn small" data-testid="ai-open" onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? "Close" : "Open"}</button></td>
            </tr>
          ))}
        </tbody></table></div>
      )}
      {open && <Transcript id={open} row={view.interviews.find((x) => x.id === open) ?? null} api={api} busy={busy} refresh={refresh} canManage={view.can?.manage !== false} />}
    </div>
  );
}

function Transcript({ id, row, api, busy, refresh, canManage }: { id: string; row: AiView["interviews"][number] | null; api: AiInterviewApi; busy: Busy; refresh: () => Promise<void>; canManage: boolean }) {
  /* the guide's language: an interview recorded before 2027-01-01 has an English reading only when the guide is in English */
  const guideLanguage = useStudio().def.localization?.sourceLanguage ?? "en";
  const [d, setD] = React.useState<InterviewDetail | null>(null);
  const live = row?.status === "in_progress";
  /* Q11: captions in the observer's language, turn by turn */
  const studio = useStudio();
  const [spoken, setSpoken] = React.useState("en");
  const [captionLang, setCaptionLang] = React.useState("");
  const liveTurns = React.useMemo(() => (d?.turns ?? []).map((t) => ({ id: String(t.seq), speaker: t.speaker, text: t.text })), [d]);
  const captions = useCaptions(studio.surveyDbId, liveTurns, spoken, captionLang);
  React.useEffect(() => {
    let gone = false;
    const load = () => api.interview(id).then((x) => { if (!gone) setD(x); }).catch(() => {});
    void load();
    if (!live) return () => { gone = true; };
    const t = setInterval(load, 3000);
    return () => { gone = true; clearInterval(t); };
  }, [api, id, live]);
  return (
    <div className="card ql-section" data-testid="ai-transcript" data-live={live ? "1" : "0"}>
      <div className="ql-row"><b>{row?.participant ?? "Interview"}</b>{live && <span className="badge info">live — updates every few seconds</span>}<span className="grow" />
        {canManage && live && <button type="button" className="btn small danger" data-testid="ai-end" onClick={() => { if (window.confirm("End this interview now? The participant is told the research team ended it; what was said is kept.")) void busy("Ending", async () => { await api.act(id, "end"); await refresh(); }); }}>End interview</button>}
        {canManage && row && !row.isTest && (row.excluded
          ? <button type="button" className="btn small" data-testid="ai-include" onClick={() => void busy("Including", async () => { await api.act(id, "include"); await refresh(); })}>Include again</button>
          : <button type="button" className="btn small" data-testid="ai-exclude" onClick={() => { const reason = window.prompt("Why exclude this interview? (e.g. speeder, not genuine)") ?? undefined; void busy("Excluding", async () => { const r = await api.act(id, "exclude", reason); if (r.transcriptKept) window.alert(`Excluded. Its transcript stays in Coding because ${r.citations} coded excerpt(s) cite it.`); await refresh(); }); }}>Exclude</button>)}
      </div>
      {row?.flags.filter((f) => f.severity !== "info").map((f, i) => <div key={i} className={`alert ${f.severity === "alert" ? "error" : "warning"}`} data-testid="ai-flag-note">{FLAG_WORD[f.kind] ?? f.kind}: {f.note}</div>)}
      {d && d.turns.length > 0 && <div className="row" style={{ gap: 8, margin: "6px 0" }}>
        <button type="button" className="btn small" data-testid="ai-transcript-download" onClick={() => {
          const csv = transcriptCsv(d.turns, { participant: row?.participant ?? "Participant", guideLanguage });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
          a.download = `interview-${row?.participant ?? id.slice(0, 8)}-transcript.csv`;
          a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }}>Download transcript (CSV)</button>
        <span className="ql-muted">The respondent's own words and, where one was made, the English translation beside them.</span>
      </div>}
      {d && d.turns.length > 0 && <CaptionPicker source={spoken} setSource={setSpoken} target={captionLang} setTarget={setCaptionLang} busy={captions.busy} error={captions.error} />}
      {!d ? <div className="sk" style={{ height: 80 }} /> : (
        <div className="table-wrap"><table className="grid ql-segments"><tbody>
          {d.turns.map((t, ti) => {
            /* G1: a participant's turn that cut the moderator short marks that turn; their voice bookkeeping is shown */
            const cut = (d.turns[ti + 1]?.decision as { voice?: { interrupted?: { seq?: number; heardChars?: number } } } | null)?.voice?.interrupted;
            const cutHere = t.speaker === "moderator" && cut && cut.seq === t.seq ? Math.max(0, Number(cut.heardChars ?? 0)) : null;
            const pv = t.speaker === "participant" ? (t.decision as { voice?: { interrupted?: unknown; previousReplyLatencyMs?: number } } | null)?.voice : null;
            return (
            <tr key={t.seq} data-testid="ai-transcript-turn" data-speaker={t.speaker} data-interrupted={cutHere !== null ? "1" : "0"}>
              <td style={{ whiteSpace: "nowrap" }}>{fmt(t.at)}</td>
              <td><b>{t.speaker === "moderator" ? "Moderator" : row?.participant ?? "Participant"}</b></td>
              <td>{cutHere !== null ? <>{t.text.slice(0, cutHere)}<s className="ql-muted" title="not heard: the participant spoke over it">{t.text.slice(cutHere)}</s> <span className="badge warning" data-testid="ai-interrupted">interrupted</span></> : t.text}
                {t.originalText && <div className="ql-muted">speech-to-text heard: “{t.originalText}”</div>}
                {t.translation && t.translation !== t.transcript?.english && <div className="ql-muted">translation: {t.translation}</div>}
                {t.transcript && <TranscriptUnder info={t.transcript} />}
                <CaptionUnder line={captions.lines?.find((l) => l.id === String(t.seq))} />
                {pv && <div className="ql-muted" data-testid="ai-voice-turn">{pv.interrupted ? "spoke over the moderator" : ""}{pv.interrupted && pv.previousReplyLatencyMs !== undefined ? " · " : ""}{pv.previousReplyLatencyMs !== undefined ? `the reply before this answer started ${(pv.previousReplyLatencyMs / 1000).toFixed(1)} s after they stopped speaking` : ""}</div>}
                {t.decision && t.decision.intent !== undefined && <div className="ql-muted" data-testid="ai-decision">{String(t.decision.intent ?? "")} · {String(t.decision.source ?? "")} · {String(t.decision.reason ?? "")}{Array.isArray(t.decision.problems) && t.decision.problems.length ? ` · replaced: ${(t.decision.problems as string[]).join("; ")}` : ""}{t.decision.interrupted ? " · after an interruption" : ""}</div>}
              </td>
            </tr>
            );
          })}
        </tbody></table></div>
      )}
      <ObserverRoom id={id} api={api} live={live} latestSeq={d?.turns.length ? d.turns[d.turns.length - 1].seq : undefined} canAsk={canManage} />
    </div>
  );
}

/**
 * Q5 — THE OBSERVER ROOM: beside the live transcript, the team's private chat, markers on moments of the interview,
 * and questions for the AI moderator (asked after the participant's next answer, or refused with the reason). The
 * participant never sees any of it.
 */
function ObserverRoom({ id, api, live, latestSeq, canAsk }: { id: string; api: AiInterviewApi; live: boolean; latestSeq?: number; canAsk: boolean }) {
  const [notes, setNotes] = React.useState<ObserverNote[] | null>(null);
  const [text, setText] = React.useState("");
  const [kind, setKind] = React.useState<"chat" | "marker" | "question">("chat");
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  React.useEffect(() => {
    let gone = false;
    const load = () => api.observer(id).then((n) => { if (!gone) { setNotes(n); setError(null); } }).catch((e) => { if (!gone) setError((e as Error).message); });
    void load();
    if (!live) return () => { gone = true; };
    const t = setInterval(load, 3000);
    return () => { gone = true; clearInterval(t); };
  }, [api, id, live]);
  const send = async () => {
    if (!text.trim()) return;
    setSending(true); setError(null);
    try { setNotes(await api.observer(id, { note: { kind, text: text.trim(), ...(kind === "marker" && latestSeq !== undefined ? { turnSeq: latestSeq } : {}) } })); setText(""); }
    catch (e) { setError((e as Error).message); }
    finally { setSending(false); }
  };
  const withdraw = async (noteId: string) => { try { setNotes(await api.observer(id, { withdraw: noteId })); } catch (e) { setError((e as Error).message); } };
  const status = (n: ObserverNote) => n.status === "queued" ? "waiting for the participant's next answer" : n.status === "asked" ? `asked at moderator turn ${n.askedSeq}` : n.status === "refused" ? `not asked: ${n.refusedReason ?? ""}` : n.status === "withdrawn" ? "withdrawn" : "";
  return (
    <div className="ql-section" data-testid="ai-observer-room">
      <div className="ql-row"><b>Observer room</b><span className="ql-muted">private to the research team — the participant never sees it</span></div>
      {error && <div className="alert warning" data-testid="ai-observer-error">{error}</div>}
      <div className="ql-observer-notes" data-testid="ai-observer-notes">
        {(notes ?? []).length === 0 && <div className="ql-muted">No notes yet.</div>}
        {(notes ?? []).map((n) => (
          <div key={n.id} className="ql-row" data-testid="ai-observer-note" data-kind={n.kind} data-status={n.status ?? ""}>
            <span className={`badge ${n.kind === "question" ? "info" : n.kind === "marker" ? "warning" : "neutral"}`}>{n.kind === "question" ? "Question" : n.kind === "marker" ? "Marker" : "Chat"}</span>
            {n.offsetMs != null && <span className="ql-muted">{fmt(n.offsetMs)}{n.turnSeq != null ? ` · turn ${n.turnSeq}` : ""}</span>}
            <span style={{ flex: 1 }}><b>{n.authorLabel ?? "Observer"}:</b> {n.body}{n.kind === "question" && <span className="ql-muted" data-testid="ai-observer-question-status"> — {status(n)}</span>}</span>
            {n.kind === "question" && n.status === "queued" && canAsk && <button type="button" className="btn small" data-testid="ai-observer-withdraw" onClick={() => void withdraw(n.id)}>Withdraw</button>}
          </div>
        ))}
      </div>
      <div className="ql-row">
        <select className="select small" data-testid="ai-observer-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="chat">Message the team</option>
          <option value="marker">Mark this moment</option>
          {canAsk && live && <option value="question">Ask the moderator</option>}
        </select>
        <input className="input" style={{ flex: 1 }} data-testid="ai-observer-text" value={text} maxLength={kind === "question" ? 300 : kind === "marker" ? 200 : 1000} placeholder={kind === "question" ? "A question the moderator asks after the next answer" : kind === "marker" ? "What happened here (e.g. pricing objection)" : "A private message to the other observers"} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(); }} />
        <button type="button" className="btn small primary" data-testid="ai-observer-send" disabled={sending || !text.trim()} onClick={() => void send()}>{kind === "question" ? "Send to moderator" : kind === "marker" ? "Mark" : "Send"}</button>
      </div>
    </div>
  );
}
const fmt = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
