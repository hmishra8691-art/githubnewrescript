import { NextRequest, NextResponse } from "next/server";
import { sttConfigured, sttUnavailableReason, transcribe } from "@rescript/ai";
import { aiInterviewDeps, billingFor, errorResponse, isFakeProvider } from "@/lib/aiInterview/runtimeDeps";
import { interviewFor } from "@/lib/aiInterview/gate";
import { meteredSessionStt } from "@/lib/metering";
import { languageTag, moderationOf, shortLanguage, speechLanguageTag } from "@rescript/engine";
import { dictationAllowed } from "@rescript/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * VOICE MODE: ONE SPOKEN CHUNK → TEXT. The body is the audio itself (≤ 4 MB — the page records an
 * answer in standalone chunks of at most 60 s, ~0.5 MB at 64 kbps, and joins the texts), the resume
 * token in `x-session-token`, the chunk's length in `x-duration-ms`. Through the configured
 * speech-to-text provider (the same `transcribe` as every recorded answer), metered per minute on the
 * study's project as `qual_ai_interview_stt`. The text comes back for the participant to CORRECT
 * before sending; the audio is not kept here (a consented recording is stored through /media).
 * 501 when no speech-to-text is configured: the page falls back to typing.
 *
 * THE LANGUAGE (2027-01-01). ROOT CAUSE of "my Hindi answer was written in English": the service was always told
 * the INTERVIEW's language, and a speech-to-text model told to expect English writes English whatever it hears.
 * Now `x-speech-language` says what the respondent is speaking — a language they chose on the page, or `auto` —
 * and, when neither the respondent nor the study says, the interview's language is the hint as before. With no
 * hint the service is asked for its own detection, and the answer says which language the words are in and how
 * that is known (`languageFrom`: detected | chosen | interview). The fake provider's `x-fake-speech` seam (tests
 * only) supplies the words and language a real service would have heard.
 */
const MAX = 4 * 1024 * 1024;
export async function POST(req: NextRequest) {
  try {
    const deps = await aiInterviewDeps({ session: req.headers.get("x-session-token") });
    const { session, study } = await interviewFor(deps, req.headers.get("x-session-token"), { live: true });
    /* a chat or hybrid study lets a text-mode respondent dictate an answer (2026-11-08); a text-only study of old does not */
    if (session.mode === "text" && !dictationAllowed(moderationOf(study.guide))) return NextResponse.json({ error: "this interview is in text mode" }, { status: 400 });
    if (!sttConfigured()) return NextResponse.json({ error: sttUnavailableReason() ?? "speech-to-text is not configured", code: "stt_unavailable" }, { status: 501 });
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX) return NextResponse.json({ error: "that piece of audio is too long — speak in shorter answers" }, { status: 413 });
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) return NextResponse.json({ error: "no audio" }, { status: 400 });
    if (bytes.length > MAX) return NextResponse.json({ error: "that piece of audio is too long — speak in shorter answers" }, { status: 413 });
    const seconds = Math.max(1, Math.min(120, (Number(req.headers.get("x-duration-ms")) || 0) / 1000 || bytes.length / 8000));
    const mime = (req.headers.get("content-type") ?? "audio/webm").split(";")[0].slice(0, 60);
    const asked = (req.headers.get("x-speech-language") ?? "").trim().toLowerCase().slice(0, 12);
    const chosen = asked && asked !== "auto" ? languageTag(asked) : "";
    const detect = asked === "auto" || (!chosen && moderationOf(study.guide).spokenLanguage === "detect");
    const hint = detect ? "" : chosen || session.language;
    const m = await meteredSessionStt(billingFor(study, session), { seconds, operation: "qual_ai_interview_stt" }, () =>
      transcribe(bytes, { ...(hint ? { language: hint } : { segments: true }), mimeType: mime, fileName: `answer.${/mp4|m4a/.test(mime) ? "m4a" : /wav/.test(mime) ? "wav" : /ogg/.test(mime) ? "ogg" : "webm"}`, durationSeconds: seconds }));
    if ("refused" in m) return NextResponse.json({ error: "Voice is unavailable right now — please type your answer.", code: "refused" }, { status: 402 });
    /* `transcribe` answers an outcome: the words, or the provider's reason (said to the participant as "type instead") */
    let out = m.value;
    /* TEST SEAM (fake provider only): what a real service would have heard — its words and language, or a failure */
    if (isFakeProvider() && req.headers.get("x-fake-speech")) {
      try {
        const f = JSON.parse(decodeURIComponent(String(req.headers.get("x-fake-speech")))) as { text?: unknown; language?: unknown; fail?: unknown; noSpeech?: unknown };
        out = f.fail ? { ok: false, reason: "scripted failure", status: 502 } : f.noSpeech ? { ok: false, reason: "no speech", noSpeech: true } : { ok: true, value: { text: String(f.text ?? ""), model: "fake-stt", ...(f.language && !hint ? { language: String(f.language) } : hint ? { language: hint } : {}) } };
      } catch { /* not a script: the fake transcript stands */ }
    }
    /* the service listened and there were no words (a cough, a door, the room): an empty piece, not a failure */
    if (!out.ok && out.noSpeech) return NextResponse.json({ ok: true, text: "", noSpeech: true, seconds }, { headers: { "cache-control": "no-store" } });
    if (!out.ok) {
      console.warn("[rescript:ai-interview] transcription failed", JSON.stringify({ session: session.id.slice(0, 8), status: out.status ?? null }));
      return NextResponse.json({ error: "Your answer could not be turned into text — please try again, or type it.", code: "stt_failed" }, { status: 502 });
    }
    const reported = hint ? "" : speechLanguageTag(out.value.language);
    const language = reported || chosen || shortLanguage(session.language);
    return NextResponse.json({ ok: true, text: String(out.value.text ?? "").trim(), seconds, language, languageFrom: reported ? "detected" : chosen ? "chosen" : "interview" }, { headers: { "cache-control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
