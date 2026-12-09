/**
 * THE MICROPHONE ON ANY TEXT FIELD — the rules, without a browser (2026-12-10).
 *
 * Voice input had been added field by field: three implementations (the Studio's recorder, the Ask box's recogniser,
 * the survey question's dictation), each on the screens someone remembered. Every other text field had none, and a
 * new field got one only if its author thought of it. `VoiceDock` (VoiceDock.tsx) is mounted once per app and offers
 * the microphone on whichever text field has the focus, so a field has it by being a text field.
 *
 * This file is the part that can be tested without a page: which fields are offered a microphone, how heard words
 * join what is already typed, and what a recogniser's error means to the person.
 */

/** what the dock needs to know about a focused element (a DOM element satisfies it) */
export interface FieldLike {
  tagName: string;
  type?: string | null;
  readOnly?: boolean;
  disabled?: boolean;
  isContentEditable?: boolean;
  getAttribute(name: string): string | null;
  closest?(selector: string): unknown;
}

/** input types that take words. Not e-mail, password, number, date: dictation into those is wrong or unsafe. */
const WORD_TYPES = new Set(["", "text", "search"]);

/**
 * Is this a field a person types words into? A textarea, or a text / search input — editable, enabled, and not
 * opted out (`data-no-voice` on it or an ancestor). `skip` is a selector for regions that have their own microphone
 * with its own rules (a survey question's dictation asks the respondent's consent and follows the survey's setting).
 */
export function voiceField(el: FieldLike | null | undefined, skip?: string): boolean {
  if (!el) return false;
  const tag = el.tagName.toUpperCase();
  if (tag !== "TEXTAREA" && tag !== "INPUT") return false;
  if (tag === "INPUT" && !WORD_TYPES.has(String(el.type ?? el.getAttribute("type") ?? "").toLowerCase())) return false;
  if (el.readOnly || el.disabled) return false;
  /* a one-time code, a card number, a name the browser fills: never dictated */
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (/one-time-code|cc-|password|username/.test(ac)) return false;
  if (el.getAttribute("data-no-voice") !== null) return false;
  if (el.closest?.("[data-no-voice]")) return false;
  if (skip && el.closest?.(skip)) return false;
  return true;
}

/**
 * Put heard words into a field's text at the caret (or over the selection). One space joins them to what is before
 * and after; what the person typed is never trimmed. Cut to `maxLength` when the field has one. Returns the new
 * text and where the caret goes.
 */
export function insertSpoken(value: string, heard: string, start: number, end: number, maxLength?: number | null): { value: string; caret: number } {
  const words = heard.replace(/\s+/g, " ").trim();
  const s = Math.max(0, Math.min(start, value.length)), e = Math.max(s, Math.min(end, value.length));
  if (!words) return { value, caret: e };
  const before = value.slice(0, s), after = value.slice(e);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^[\s.,;:!?)]/.test(after) ? " " : "";
  let piece = `${lead}${words}${trail}`;
  if (typeof maxLength === "number" && maxLength > 0) {
    const room = maxLength - before.length - after.length;
    if (room <= 0) return { value, caret: e };
    if (piece.length > room) piece = piece.slice(0, room);
  }
  return { value: `${before}${piece}${after}`, caret: before.length + piece.length - (trail && piece.endsWith(trail) ? trail.length : 0) };
}

/** what a recogniser's or a recorder's failure means, in words for the person */
export function voiceProblem(code: string): string {
  switch (code) {
    case "not-allowed": case "service-not-allowed": case "NotAllowedError": case "SecurityError":
      return "The microphone is blocked for this site. Allow it in the browser's address bar, then try again.";
    case "audio-capture": case "NotFoundError": case "NotReadableError": case "OverconstrainedError":
      return "No microphone was found. Connect one, or type instead.";
    case "no-speech": return "Nothing was heard. Try again, a little closer to the microphone.";
    case "network": return "The browser could not reach its speech service. Check the connection, or type instead.";
    case "language-not-supported": return "This browser cannot take dictation in this language. Type instead.";
    case "unsupported": return "This browser cannot turn speech into text. Use Chrome, Edge or Safari, or type instead.";
    case "aborted": return "";
    default: return "Voice typing stopped. Try again, or type instead.";
  }
}

/** the language to recognise: the field's own, the page's, the browser's */
export function voiceLang(field: string | null | undefined, page: string | null | undefined, browser: string | null | undefined): string {
  const pick = [field, page, browser].map((x) => (x ?? "").trim()).find((x) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(x));
  if (!pick) return "en-US";
  /* a bare "en" from a page's lang attribute: the recogniser wants a region where it has a default */
  return pick.length === 2 && browser && browser.toLowerCase().startsWith(`${pick.toLowerCase()}-`) ? browser : pick;
}

/**
 * A microphone a screen already put beside its own field (the Ask box, the Intelligent mode composer, the theme
 * assistant, a survey question's dictation). The dock does not add a second one: it looks for one of these within
 * the field's nearest two containers.
 */
export const OWN_MIC = '[data-testid$="-mic"], [data-testid*="dictate"], [data-testid$="-voice"], [data-voice-button], .rs-speech-btn';
