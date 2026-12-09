/**
 * A QUALTRICS SURVEY'S CUSTOM CSS, on this survey's page (2026-12-08).
 *
 * The look-and-feel CSS of an export (Survey Options → CustomStyles.customCSS, and any `<style>` in the header) was
 * not read at all. Most of it cannot simply be copied: it is written against Qualtrics' page — `.Skin .QuestionText`,
 * `#QID12 .QuestionBody`, `tr.ChoiceRow` — and this survey's page has none of those names.
 *
 * So each rule is read selector by selector:
 *
 *   - a part of the page both have is TRANSLATED (`#QID12`, `.QuestionText`, `.QuestionBody`, `.InputText`,
 *     `#NextButton`, and `.Skin` itself, which is the survey);
 *   - a class the AUTHOR wrote into their own question HTML (`.cmp-table`, `.attr-tooltip`) is kept as it is — the
 *     question's HTML still carries it;
 *   - anything else that names Qualtrics' own page (`.LanguageSelectorContainer`, `tr.ChoiceRow`, `#Plug`) is left
 *     out, and counted, because here it would match nothing.
 *
 * What comes out is ordinary author CSS for a survey-wide style; the engine's own gate (`scopeCss`) still scopes and
 * checks it. Nothing here decides what is safe.
 */

/** Qualtrics writes its page classes in PascalCase; these are the ones its rich-text editor puts into the author's own HTML */
const EDITOR_CLASSES = new Set(["UserTable"]);

export interface CssTranslation {
  /** author CSS for a survey-wide style ("" when nothing could be carried) */
  css: string;
  kept: number;
  /** rules left out, with the selector and why */
  dropped: { selector: string; reason: string }[];
}

type Node = { kind: "rule"; selector: string; body: string } | { kind: "at"; name: string; prelude: string; body: string | null };

/** top-level rules and at-rules of a stylesheet; throws on unbalanced braces */
function parse(css: string): Node[] {
  const out: Node[] = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    let j = i, q: string | null = null;
    for (; j < n; j++) {
      const ch = css[j];
      if (q) { if (ch === "\\") j++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === "{" || ch === ";") break;
    }
    const head = css.slice(i, j).trim();
    if (j >= n) { if (head) throw new Error("a rule has no body"); break; }
    if (css[j] === ";") { if (head.startsWith("@")) { const m = /^@([\w-]+)\s*([\s\S]*)$/.exec(head)!; out.push({ kind: "at", name: m[1].toLowerCase(), prelude: m[2], body: null }); } i = j + 1; continue; }
    let depth = 0, k = j;
    q = null;
    for (; k < n; k++) {
      const ch = css[k];
      if (q) { if (ch === "\\") k++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") { depth--; if (depth === 0) break; }
    }
    if (k >= n) throw new Error("a brace is never closed");
    const body = css.slice(j + 1, k);
    if (head.startsWith("@")) { const m = /^@([\w-]+)\s*([\s\S]*)$/.exec(head)!; out.push({ kind: "at", name: m[1].toLowerCase(), prelude: m[2].trim(), body }); }
    else if (head) out.push({ kind: "rule", selector: head, body: body.trim() });
    i = k + 1;
  }
  return out;
}

function splitList(sel: string): string[] {
  const out: string[] = [];
  let cur = "", depth = 0;
  for (const ch of sel) {
    if (ch === "(" || ch === "[") depth++; else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** one selector, on this survey's page; null with the reason when it names a part of the page this survey does not have */
export function translateSelector(selector: string, questionId: (qid: string) => string | undefined): { selector: string } | { reason: string } {
  let s = selector.trim().replace(/\s+/g, " ");
  /* the page and the skin are the survey */
  s = s.replace(/^(?:(?:html|body)(?:\.[\w-]+)*\s+)+/i, "").replace(/^(?:html|body)$/i, "&");
  s = s.replace(/^\.Skin(?=$|[\s>])\s*>?\s*/, "").replace(/^body\.Skin\s*/, "");
  if (!s) s = "&";
  let missing = "";
  s = s
    .replace(/#NextButton\b/g, '[data-testid="rs-next"]')
    .replace(/(?:\.QuestionOuter)?\.(QID\d+)\b/g, (_m, q: string) => { const id = questionId(q); if (!id) missing = q; return id ? `[data-qid="${id}"]` : ""; })
    .replace(/#(QID\d+)\b/g, (_m, q: string) => { const id = questionId(q); if (!id) missing = q; return id ? `[data-qid="${id}"]` : ""; })
    .replace(/\.QuestionText\b/g, '[data-rs-el="text"]')
    .replace(/\.(?:QuestionOuter|QuestionBody)\b/g, "[data-qid]")
    .replace(/(?:textarea|input)?\.(?:InputText|TextEntryBox)\b/g, ':is(input[type="text"], textarea)');
  if (missing) return { reason: `it names ${missing}, which is not in the imported survey` };
  /* a question inside itself: "#QID3 .QuestionBody" is the question's own card */
  s = s.replace(/(\[data-qid="[^"]+"\]) \[data-qid\](?!=)/g, "$1");
  const bare = s.replace(/\[[^\]]*\]/g, "").replace(/:is\([^)]*\)/g, "");
  const ids = bare.match(/#[A-Za-z_][\w-]*/g) ?? [];
  if (ids.length) return { reason: `it names ${ids[0]}, an element of Qualtrics' own page` };
  const theirs = (bare.match(/\.[A-Za-z_][\w-]*/g) ?? []).map((c) => c.slice(1)).filter((c) => /^[A-Z]/.test(c) && !EDITOR_CLASSES.has(c));
  if (theirs.length) return { reason: `it names .${theirs[0]}, a part of Qualtrics' own page` };
  if (/^[+~]/.test(s) || /[+~]\s*$/.test(s)) return { reason: "it styles an element beside one that is not on this page" };
  return { selector: s };
}

export function translateQualtricsCss(source: string, questionId: (qid: string) => string | undefined): CssTranslation {
  const dropped: CssTranslation["dropped"] = [];
  let kept = 0;
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--|-->/g, "");
  let nodes: Node[];
  try { nodes = parse(text); } catch (e) { return { css: "", kept: 0, dropped: [{ selector: "(the whole stylesheet)", reason: `it does not parse: ${(e as Error).message}` }] }; }
  const emit = (ns: Node[]): string => {
    let out = "";
    for (const node of ns) {
      if (node.kind === "at") {
        if ((node.name === "media" || node.name === "supports") && node.body !== null) {
          let inner: Node[];
          try { inner = parse(node.body); } catch { dropped.push({ selector: `@${node.name} ${node.prelude}`, reason: "its contents do not parse" }); continue; }
          const body = emit(inner);
          if (body) out += `@${node.name} ${node.prelude}{${body}}`;
        } else if (/keyframes$/.test(node.name) && node.body !== null) out += `@keyframes ${node.prelude}{${node.body.trim()}}`;
        else dropped.push({ selector: `@${node.name} ${node.prelude}`.trim().slice(0, 80), reason: `an @${node.name} rule is not carried` });
        continue;
      }
      if (!node.body) continue;
      const ok: string[] = [];
      for (const one of splitList(node.selector)) {
        const t = translateSelector(one, questionId);
        if ("selector" in t) ok.push(t.selector); else dropped.push({ selector: one.slice(0, 80), reason: t.reason });
      }
      if (ok.length) { out += `${[...new Set(ok)].join(",")}{${node.body}}`; kept++; }
    }
    return out;
  };
  const css = emit(nodes);
  return { css, kept, dropped };
}

/** the top-level rules of a stylesheet this module produced, one string each (an @media block is one) */
export function splitTopLevel(css: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") { depth--; if (depth === 0) { out.push(css.slice(start, i + 1)); start = i + 1; } }
  }
  return out.filter((x) => x.trim());
}
