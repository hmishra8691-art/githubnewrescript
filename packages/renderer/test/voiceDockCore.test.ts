import { test } from "node:test";
import assert from "node:assert/strict";
import { insertSpoken, voiceField, voiceLang, voiceProblem, type FieldLike } from "../src/voiceDockCore.ts";

const el = (tagName: string, attrs: Record<string, string> = {}, extra: Partial<FieldLike> & { inside?: string[] } = {}): FieldLike => ({
  tagName, type: attrs.type ?? null, readOnly: extra.readOnly, disabled: extra.disabled,
  getAttribute: (n) => (n in attrs ? attrs[n] : null),
  closest: (sel) => (extra.inside ?? []).some((s) => sel.split(",").map((x) => x.trim()).includes(s)) ? {} : null,
});

test("a microphone is offered on fields that take words, and on no other", () => {
  assert.equal(voiceField(el("TEXTAREA")), true);
  assert.equal(voiceField(el("INPUT")), true, "an input with no type is a text input");
  assert.equal(voiceField(el("input", { type: "text" })), true);
  assert.equal(voiceField(el("INPUT", { type: "search" })), true);
  for (const type of ["password", "email", "number", "date", "checkbox", "file", "tel", "url", "hidden"]) assert.equal(voiceField(el("INPUT", { type })), false, type);
  assert.equal(voiceField(el("SELECT")), false); assert.equal(voiceField(el("DIV")), false); assert.equal(voiceField(null), false);
  assert.equal(voiceField(el("TEXTAREA", {}, { readOnly: true })), false);
  assert.equal(voiceField(el("INPUT", {}, { disabled: true })), false);
  assert.equal(voiceField(el("INPUT", { autocomplete: "one-time-code" })), false);
  assert.equal(voiceField(el("INPUT", { autocomplete: "cc-number" })), false);
});

test("a field or a region can opt out, and a region with its own microphone is left to it", () => {
  assert.equal(voiceField(el("TEXTAREA", { "data-no-voice": "" })), false);
  assert.equal(voiceField(el("TEXTAREA", {}, { inside: ["[data-no-voice]"] })), false);
  assert.equal(voiceField(el("TEXTAREA", {}, { inside: ["[data-qid]"] }), "[data-qid], .rs-speech"), false, "a survey question's dictation has its own consent");
  assert.equal(voiceField(el("TEXTAREA", {}, { inside: ["[data-qid]"] })), true, "only when the app says to skip it");
});

test("heard words join the text at the caret with one space, and typed text is never trimmed", () => {
  assert.deepEqual(insertSpoken("", " hello  world ", 0, 0), { value: "hello world", caret: 11 });
  assert.deepEqual(insertSpoken("I think", "it is good", 7, 7), { value: "I think it is good", caret: 18 });
  assert.deepEqual(insertSpoken("I think ", "it is good", 8, 8), { value: "I think it is good", caret: 18 }, "no second space");
  /* in the middle: a space each side, the caret after the words */
  assert.deepEqual(insertSpoken("red car", "fast", 3, 3), { value: "red fast car", caret: 8 });
  /* before punctuation: no space is put in front of the full stop */
  assert.deepEqual(insertSpoken("It was.", "very good", 6, 6), { value: "It was very good.", caret: 16 });
  /* a selection is replaced */
  assert.deepEqual(insertSpoken("the old way", "new", 4, 7), { value: "the new way", caret: 7 });
  assert.deepEqual(insertSpoken("  keep  ", "", 2, 2), { value: "  keep  ", caret: 2 }, "nothing heard: nothing changed");
});

test("a field's maximum length is respected", () => {
  assert.equal(insertSpoken("abc", "defghij", 3, 3, 8).value, "abc defg");
  assert.equal(insertSpoken("abcdefgh", "more", 8, 8, 8).value, "abcdefgh", "a full field takes nothing");
  assert.equal(insertSpoken("abc", "def", 3, 3, 0).value, "abc def", "0 is no limit");
});

test("a failure is said in words that tell the person what to do; a deliberate stop says nothing", () => {
  assert.match(voiceProblem("not-allowed"), /blocked/); assert.match(voiceProblem("NotAllowedError"), /blocked/);
  assert.match(voiceProblem("audio-capture"), /No microphone/); assert.match(voiceProblem("no-speech"), /Nothing was heard/);
  assert.match(voiceProblem("unsupported"), /Chrome, Edge or Safari/); assert.match(voiceProblem("network"), /speech service/);
  assert.equal(voiceProblem("aborted"), ""); assert.match(voiceProblem("something-new"), /type instead/);
});

test("the language: the field's, then the page's, then the browser's", () => {
  assert.equal(voiceLang("hi-IN", "en", "en-GB"), "hi-IN");
  assert.equal(voiceLang(null, "fr-FR", "en-GB"), "fr-FR");
  assert.equal(voiceLang(null, "en", "en-GB"), "en-GB", "a bare page language takes the browser's region");
  assert.equal(voiceLang(null, "de", "en-GB"), "de");
  assert.equal(voiceLang("", "", ""), "en-US"); assert.equal(voiceLang("not a tag!", null, "pt-BR"), "pt-BR");
});
