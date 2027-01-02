import { z } from "zod";

/**
 * AI-MODERATED INTERVIEWS (2026-10-22) — how an interview guide (`qualStudy`,
 * kind "interview") is run by an AI moderator, one participant at a time,
 * asynchronously, from a public link: which modes the participant may use
 * (text chat, voice, voice + camera), how long it should take, how deep the
 * moderator probes each question, which objectives it must cover, in which
 * languages, the screener and quotas, the persona, the stimuli shown, the
 * thank-you / incentive / redirect, and the hard cost caps.
 *
 * It is CONFIGURATION, so it lives on the definition beside the guide
 * (`qualStudy.aiModeration`) — versioned, cloned, undone and edited by
 * Intelligent Mode through the gate (`configure_ai_interviews`). What the
 * interviews PRODUCE (participants, sessions, turns, costs, flags) is data and
 * lives in its own tables (migration 0069); a launched study keeps a SNAPSHOT
 * of the guide and this configuration, so editing the guide during fieldwork
 * never changes an interview already running.
 *
 * Consent text is NOT here: it is the guide's (`qualStudy.consent`), and a
 * study cannot be launched without a consent statement.
 */

/** text = chat; voice = spoken turns (speech-to-text in, speech out); video = voice + the participant's camera recorded per answer */
export const AI_INTERVIEW_MODES = ["text", "voice", "video"] as const;
export const AiInterviewMode = z.enum(AI_INTERVIEW_MODES);
export type AiInterviewMode = z.infer<typeof AiInterviewMode>;

/** none = ask and move on; light = up to 1 follow-up when an answer is thin; deep = up to 3, for reasons, examples, feelings */
export const AI_PROBING_DEPTHS = ["none", "light", "deep"] as const;
export const AiProbingDepth = z.enum(AI_PROBING_DEPTHS);
export type AiProbingDepth = z.infer<typeof AiProbingDepth>;

export const AiProbingRule = z.object({
  /** a guide question id (`s2q1`) */
  questionId: z.string(),
  depth: AiProbingDepth,
  /** overrides the depth's default (none 0, light 1, deep 3) */
  maxFollowUps: z.number().int().min(0).max(5).optional(),
  /**
   * Q3 (moderator v2) — LADDERING: after the first answer, ask why what they said matters to them, rung by rung
   * (attribute → consequence → personal value), up to this many rungs; stops early once they name a personal value.
   */
  ladder: z.number().int().min(1).max(5).optional(),
});
export type AiProbingRule = z.infer<typeof AiProbingRule>;

export const AiScreenerOption = z.object({
  label: z.string(),
  /** false = choosing it screens the participant out */
  qualifies: z.boolean().default(true),
  /** the participant segment (quota cell) the answer puts them in */
  segment: z.string().optional(),
});
export type AiScreenerOption = z.infer<typeof AiScreenerOption>;

export const AiScreenerQuestion = z.object({
  id: z.string(),
  text: z.string(),
  kind: z.enum(["single", "multi", "number"]).default("single"),
  options: z.array(AiScreenerOption).default([]),
  /** number: qualifies inside [min, max] */
  min: z.number().optional(),
  max: z.number().optional(),
  /** copied from this survey question (its text and options) when the screener was configured */
  fromQuestionId: z.string().optional(),
});
export type AiScreenerQuestion = z.infer<typeof AiScreenerQuestion>;

export const AiQuota = z.object({ segment: z.string(), target: z.number().int().nonnegative() });
export type AiQuota = z.infer<typeof AiQuota>;

/**
 * what the guide's `stimuli` names point at: an image or a video (https or the project's asset), a concept text,
 * Q3: a CONCEPT board (a title, the concept's text and, optionally, its picture) or a SCREEN SHARE task (the
 * participant is asked to share their screen and show something; `text` says what — recorded with their consent)
 */
export const AiStimulus = z.object({
  name: z.string(),
  kind: z.enum(["image", "video", "text", "concept", "screen_share"]),
  url: z.string().optional(),
  text: z.string().optional(),
  alt: z.string().optional(),
});
export type AiStimulus = z.infer<typeof AiStimulus>;

export const AiPersona = z.object({
  name: z.string().default("Alex"),
  tone: z.enum(["warm", "neutral", "professional", "casual"]).default("warm"),
  /** a short note on manner ("speaks plainly, avoids jargon") — never instructions about the participant */
  style: z.string().optional(),
});
export type AiPersona = z.infer<typeof AiPersona>;

/**
 * HOW A VOICE INTERVIEW TALKS (G1 2026-10-22): turn_based = tap to speak, check the transcript, send;
 * conversation = hands-free, the participant can interrupt the moderator (barge-in), each utterance sent
 * at the end of their turn; realtime = a speech-to-speech provider (AI_REALTIME_*), offered only when one
 * is configured. Absent on a study launched before = turn_based and conversation.
 */
export const AI_VOICE_STYLES = ["turn_based", "conversation", "realtime"] as const;
export const AiVoiceStyle = z.enum(AI_VOICE_STYLES);
export type AiVoiceStyle = z.infer<typeof AiVoiceStyle>;

/**
 * ONE STUDY LANGUAGE'S WORDING (G1 2026-10-22) — made once at launch through the translation provider,
 * kept with the guide (and its launch snapshot), reviewable and editable in the Studio:
 *   texts  the guide's own words by key (q:<step>, lead:<step>, probe:<step>:<i>, ask:<step>:<i>,
 *          if:<step>:<i>, opening, closing, thanks, incentive, obj:<id>, stim:<name>, consent.*, title,
 *          scr:<id>, scr:<id>:<i>) — what the scripted fallback says when the AI is unavailable
 *   words  the moderator's rule wording (only for a language without built-in wording)
 *   ui     the participant page's labels (only for a language without built-in labels)
 */
export const AiLanguagePack = z.object({
  language: z.string(),
  source: z.enum(["machine", "edited"]).default("machine"),
  provider: z.string().optional(),
  translatedAt: z.string().optional(),
  /** a fingerprint of the source wording it was made from: a changed guide shows the pack as out of date */
  sourceHash: z.string().optional(),
  texts: z.record(z.string()).default({}),
  words: z.record(z.string()).default({}),
  ui: z.record(z.string()).default({}),
});
export type AiLanguagePack = z.infer<typeof AiLanguagePack>;

export const AiModeration = z.object({
  enabled: z.boolean().default(true),
  modes: z.array(AiInterviewMode).min(1).default(["text"]),
  /** the interview's time budget; the guide's duration when absent */
  targetMinutes: z.number().int().min(3).max(120).optional(),
  /** a hard cap on moderator turns per interview */
  maxTurns: z.number().int().min(4).max(200).default(40),
  defaultProbing: AiProbingDepth.default("light"),
  probing: z.array(AiProbingRule).default([]),
  /** objectives the moderator must cover; the guide's objectives when empty */
  objectives: z.array(z.string()).default([]),
  /** BCP-47 codes the participant may choose; empty = the participant's own language (any the provider handles) */
  languages: z.array(z.string()).default([]),
  screener: z.array(AiScreenerQuestion).default([]),
  quotas: z.array(AiQuota).default([]),
  /** completed interviews wanted; the link closes itself at this number */
  targetCompletes: z.number().int().positive().optional(),
  /** voice / video: storing the recording is optional for the participant, or required to take part */
  recordingConsent: z.enum(["optional", "required"]).default("optional"),
  incentive: z.string().optional(),
  thankYouMessage: z.string().optional(),
  /** where the participant goes after the thank-you (a panel's return link) — https only */
  redirectUrl: z.string().optional(),
  persona: AiPersona.default({}),
  stimuli: z.array(AiStimulus).default([]),
  /** hard cap on AI spend per interview (USD, customer charge); the interview finishes on the guide's scripted questions past it */
  costCapUsd: z.number().positive().max(50).default(1.5),
  /** hard cap on AI spend for the whole study (USD); the link stops taking new participants past it */
  studyBudgetUsd: z.number().positive().optional(),
  /** a nudge after this many seconds without an answer */
  silenceSeconds: z.number().int().min(20).max(600).default(120),
  /** voice modes the participant may choose (G1); absent = turn_based and conversation */
  voiceStyles: z.array(AiVoiceStyle).optional(),
  /** each study language's wording for the scripted fallback and the participant page (G1), by language code */
  translations: z.record(AiLanguagePack).optional(),
  /**
   * HOW RESPONDENTS TAKE PART (2026-11-08): voice = a spoken conversation; chat = a chat link, typed answers with a
   * microphone to dictate any answer; hybrid = both in one interview, switching at will. Absent = read from `modes`
   * (a study launched before keeps exactly what it had).
   */
  format: z.enum(["voice", "chat", "hybrid"]).optional(),
  /** the follow-ups any probed question may get (0–5), overriding the depth's default; a question's own rule still wins */
  maxFollowUps: z.number().int().min(0).max(5).optional(),
  /** may the moderator follow an unexpected but relevant point the guide does not name */
  exploreBeyondGuide: z.boolean().default(true),
  /** how long the moderator waits through a pause before taking an answer as finished (voice) */
  patience: z.enum(["quick", "balanced", "patient"]).default("balanced"),
  /**
   * 2027-01-01: the shortest silence (seconds) after which the moderator may take a spoken answer as finished,
   * whatever the words suggest. Absent = the turn-taking engine's own waits (and the respondent's measured pace).
   * "That's all" and the respondent's "I'm done" button are never delayed by it.
   */
  minPauseSeconds: z.number().min(0.5).max(12).optional(),
  /**
   * 2027-01-01: an English reading of answers given in another language. live = shown to the respondent beside
   * their words while they speak, and kept; record = kept for the research team only; off = none is made.
   * Absent = live. The respondent's own words are always the transcript; the English never replaces them.
   */
  englishTranslation: z.enum(["live", "record", "off"]).optional(),
  /**
   * 2027-01-01: the language the speech-to-text service is told to expect. interview = the interview's language
   * (the respondent can say they are speaking another); detect = nothing is assumed and the service works it out
   * per piece of speech — for studies where respondents answer in whichever language they like. Absent = interview.
   */
  spokenLanguage: z.enum(["interview", "detect"]).optional(),
  /** Q3: stop probing a question once follow-ups bring nothing new (the topic is exhausted) */
  stopWhenExhausted: z.boolean().default(true),
  /** Q3: keep each section to its minutes (the guide's, or a share of the interview by its questions); a section well over moves on */
  sectionTiming: z.boolean().default(true),
});
export type AiModeration = z.infer<typeof AiModeration>;

export const AI_INTERVIEW_FORMATS = ["voice", "chat", "hybrid"] as const;
export type AiInterviewFormat = (typeof AI_INTERVIEW_FORMATS)[number];
/** the format a configuration amounts to: its own, else read from the modes it offers */
export function interviewFormatOf(m: Pick<AiModeration, "format" | "modes">): AiInterviewFormat {
  if (m.format) return m.format;
  const voice = m.modes.some((x) => x !== "text"), text = m.modes.includes("text");
  return voice && text ? "hybrid" : voice ? "voice" : "chat";
}
/** the modes a format offers (video stays wherever the researcher turned it on) */
export function modesForFormat(format: AiInterviewFormat, current: readonly AiInterviewMode[] = []): AiInterviewMode[] {
  const video = current.includes("video") ? ["video" as const] : [];
  return format === "chat" ? ["text"] : format === "voice" ? ["voice", ...video] : ["text", "voice", ...video];
}
/** can a respondent dictate an answer by microphone in a text session of this study */
export const dictationAllowed = (m: Pick<AiModeration, "format" | "modes">) => { const f = interviewFormatOf(m); return f === "chat" || f === "hybrid"; };

/** the follow-ups a depth allows when no rule overrides it */
export const PROBE_DEPTH_FOLLOW_UPS: Record<AiProbingDepth, number> = { none: 0, light: 1, deep: 3 };
