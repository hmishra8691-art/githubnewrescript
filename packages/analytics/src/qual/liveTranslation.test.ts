import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPTION_NOTE, captionKey, captionLines, captionQueue, checkCaption, glossOf, glossQueue, sameLanguage, themesByLanguage, type LiveTurn } from "./liveTranslation.js";
import { fixtureSegments, fixtureState } from "./fixture.js";

const turns: LiveTurn[] = [
  { id: "t1", speaker: "Moderator", text: "¿Qué le hizo pensar en cambiar de proveedor?", at: 5 },
  { id: "t2", speaker: "P1", text: "El precio subió 2 veces en 12 meses. Llame a María al +34 612 345 678 o maria@correo.es.", at: 12 },
  { id: "t3", speaker: "P1", text: "   ", at: 20 },
  { id: "t4", speaker: "P1", text: "Honestly the app is fine.", at: 30, language: "en" },
];
const opts = { source: "es", target: "en", redact: { names: ["María"] } };

test("only what is new and in another language is sent, redacted, within the batch", () => {
  const q = captionQueue(turns, {}, opts);
  assert.deepEqual(q.items.map((i) => i.key), [captionKey(turns[0], "en"), captionKey(turns[1], "en")], "the empty turn and the English turn are not sent");
  assert.equal(q.items[1].text, "El precio subió 2 veces en 12 meses. Llame a [name] al [phone] o [email].");
  assert.equal(q.redacted, 1);
  assert.equal(q.items[0].kind, "interview transcript turn");
  /* what is already translated is not sent again; an edited turn is */
  const have = { [captionKey(turns[0], "en")]: "What made you think about switching provider?" };
  assert.deepEqual(captionQueue(turns, have, opts).items.map((i) => i.key), [captionKey(turns[1], "en")]);
  assert.notEqual(captionKey({ id: "t1", text: "otra cosa" }, "en"), captionKey(turns[0], "en"));
  assert.notEqual(captionKey(turns[0], "fr"), captionKey(turns[0], "en"), "a caption is per language");
  /* the batch is bounded and says what is left */
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, speaker: "P", text: `frase número ${i}` }));
  const b = captionQueue(many, {}, { ...opts, maxItems: 10 });
  assert.equal(b.items.length, 10);
  assert.equal(b.remaining, 20);
  assert.equal(captionQueue(turns, {}, { ...opts, target: "es" }).items.length, 1, "an observer reading Spanish needs only the English turn");
  assert.ok(sameLanguage("es-MX", "es") && !sameLanguage("", "") && !sameLanguage(null, "en"));
});

test("a caption is shown only if it is a translation: not empty, not far longer, the same numbers", () => {
  assert.deepEqual(checkCaption("El precio subió 2 veces en 12 meses.", " The price went up 2 times in 12 months. "), { ok: true, text: "The price went up 2 times in 12 months." });
  assert.match((checkCaption("El precio subió 2 veces en 12 meses.", "The price went up 3 times in 12 months.") as { why: string }).why, /numbers in the translation differ/);
  assert.match((checkCaption("Subió 2 veces.", "It went up.") as { why: string }).why, /numbers/);
  assert.match((checkCaption("Sí.", "") as { why: string }).why, /no translation came back/);
  assert.match((checkCaption("Sí.", "Yes. ".repeat(40)) as { why: string }).why, /far longer/);
  assert.equal(checkCaption("Cuesta 1.200,50 euros", "It costs 1,200.50 euros").ok, true, "number formatting may change between languages");
});

test("lines: the original is always there; a failed caption is flagged, not shown; redacted text is what is checked", () => {
  const have = {
    [captionKey(turns[0], "en")]: "What made you think about switching provider?",
    [captionKey(turns[1], "en")]: "The price went up 2 times in 12 months. Call [name] on [phone] or [email].",
  };
  const lines = captionLines(turns, have, opts);
  assert.deepEqual(lines.map((l) => [l.id, l.state]), [["t1", "translated"], ["t2", "translated"], ["t4", "same_language"]]);
  assert.equal(lines[1].original, turns[1].text, "the observer still sees what was said");
  assert.match(lines[1].caption!, /Call \[name\] on \[phone\]/);
  const bad = captionLines(turns, { ...have, [captionKey(turns[1], "en")]: "The price went up 5 times." }, opts);
  assert.equal(bad[1].state, "check");
  assert.equal(bad[1].caption, null);
  assert.match(bad[1].note!, /numbers/);
  assert.equal(captionLines(turns, {}, opts)[0].state, "waiting");
  assert.match(CAPTION_NOTE, /The record is what the participant said/);
});

test("across languages: themes beside each language, and a gloss only for quotes in another language", () => {
  const state = fixtureState(), segments = fixtureSegments();
  const lang = (id: string) => (id === "src3" ? "hi" : "en");
  const by = themesByLanguage(state, segments, lang)!;
  assert.deepEqual(by.languages.sort(), ["en", "hi"]);
  const row = by.table.rows[0];
  assert.equal(row.byGroup.en.sources + row.byGroup.hi.sources, row.total.sources);
  assert.match(by.note, /Coding was done on each transcript in its own language/);
  assert.equal(themesByLanguage(state, segments, () => "en"), null, "one language: nothing to compare");
  assert.equal(themesByLanguage(state, segments, () => null), null);
  const quotes = [{ excerptId: "e1", quote: "El precio subió 2 veces.", language: "es" }, { excerptId: "e2", quote: "The app is fine.", language: "en" }];
  const q = glossQueue(quotes, {}, { target: "en" });
  assert.deepEqual(q.items.map((i) => [i.kind, i.text]), [["interview quote", "El precio subió 2 veces."]]);
  const have = { [q.items[0].key]: "The price went up 2 times." };
  assert.equal(glossOf(quotes[0], have, "en"), "The price went up 2 times.");
  assert.equal(glossOf(quotes[1], have, "en"), null);
  assert.equal(glossOf(quotes[0], { [q.items[0].key]: "The price went up 9 times." }, "en"), null, "a gloss that changed the number is not shown");
});
