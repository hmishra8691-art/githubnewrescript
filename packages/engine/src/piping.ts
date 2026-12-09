import type { SurveyDefinition, Question, Option } from "@rescript/schema";
import type { EvalContext } from "./evaluate.js";
import { findLoopScope, getQuestionByCodeOrVar, lookupAnswer, loopValue } from "./state.js";
import { flattenVariables } from "./flatten.js";
import { evaluateExpression } from "./calc.js";
import { calcOptionsFor, noteCalcOutcome } from "./calcContext.js";
import { escapeHtml, sanitizeHtml } from "./html.js";
import { isGeoAnswer, geoText, round6, formatMetres } from "./geo.js";
import { interviewText, isInterviewAnswer } from "./interview.js";
import { isOtherOption, otherOptions, otherRows, otherTextFor, rowOtherCode } from "./otherSpecify.js";
import {
  PIPE_TOKEN_RE,
  parsePipeBody,
  formatPipeValues,
  systemPipeProblem,
  isSystemPipeRef,
  type PipeToken,
} from "./pipingTokens.js";
import { embeddedCatalog } from "./embedded.js";

/**
 * Piping (requirement §5, extended by §16–25).
 *
 * Token syntax — usable in question text, instructions, option labels,
 * HTML blocks, end messages and (via ctx.pipe()) custom scripts:
 *
 *   {{Q1}}                 answer label(s) of Q1 (labels for coded questions)
 *   {{Q1.value}}           raw answer code(s)/value
 *   {{Q1.label}}           label(s) — explicit form
 *   {{Q1.labels|join:, }}  multi-select labels with custom joiner
 *   {{Q1.labels|and}}      "Apple, Orange and Banana"        (req §25)
 *   {{Q1.labels|bullets}}  bulleted list
 *   {{Q1.count}}           number of selections
 *   {{Q1.first}} {{Q1.last}}
 *   {{Q1.rank}}            ranking order, best first
 *   {{Q1.displayed}}       options Q1 actually showed this respondent
 *   {{Q1.remaining}}       options shown but not selected
 *   {{Q1[2].label}}        label of the row "2" answer (matrix/composite)
 *   {{Q1.other}}           what they typed in the first "Other, specify" box
 *   {{Q1[97].other}}       what they typed in option 97's box, specifically
 *   {{calc.TOTAL_SCORE}}   calculated variable
 *   {{ed.PANEL_ID}}        embedded data
 *   {{loop.label}} {{loop.code}} {{loop.index}}
 *   {{expr: Q1 + Q2}}      inline calc-DSL expression
 *
 * The structured form of these tokens lives in `pipingTokens.ts`; the visual
 * builder in Studio composes descriptors and serialises them here.
 */

/**
 * `displayed` / `remaining` need the option pipeline, which itself needs
 * piping to resolve labels. Rather than importing in a circle, the pipeline
 * registers itself here on load.
 */
type DisplayedResolver = (q: Question, ctx: EvalContext) => Option[];
let displayedResolver: DisplayedResolver | null = null;
export function registerDisplayedOptionsResolver(fn: DisplayedResolver): void {
  displayedResolver = fn;
}

/**
 * FIRST / LAST / Nth row & option addressing (`evaluate.ts`'s
 * `resolveSourceValue`, for `ConditionSource.rowPosition` / `optionPosition`)
 * needs the question's EFFECTIVE, carry-forward resolved list, which lives in
 * `carryforward.ts`.
 *
 * Registered HERE rather than inside `evaluate.ts` itself, even though this
 * is only consumed by `evaluate.ts`: `evaluate.ts` sits on a real runtime
 * cycle (evaluate.ts -> countCondition.ts -> carryforward.ts -> evaluate.ts,
 * via `evaluateCount`/`effectiveQuestion`), so a registration call made from
 * carryforward.ts's own top level reaching back into a `let` inside
 * evaluate.ts can hit that variable before evaluate.ts has finished its own
 * module initialization, depending on which module in the cycle happens to
 * load first (`ReferenceError: Cannot access '...' before initialization`).
 * `piping.ts` has no runtime edge back to `evaluate.ts` — only a type import,
 * erased at compile time — so it is a safe, cycle-free place for both
 * `evaluate.ts` and `carryforward.ts` to share this without either importing
 * the other.
 */
type EffectiveListsResolver = (
  q: Question,
  ctx: EvalContext,
) => { rows: { code: string | number }[]; options: { code: string | number }[] };
let effectiveListsResolver: EffectiveListsResolver | null = null;
export function registerEffectiveRowsResolver(fn: EffectiveListsResolver): void {
  effectiveListsResolver = fn;
}
export function getEffectiveListsResolver(): EffectiveListsResolver | null {
  return effectiveListsResolver;
}

/**
 * "Does this bare `{{NAME}}` reach anything?" — the SAME predicate
 * `lintSurveyLogic` uses, reached through a registration hook rather than an
 * import.
 *
 * The import was the obvious spelling and it deadlocks the package:
 * `lintLogic` reaches `carryforward`, `carryforward` registers itself here on
 * load, and `piping` importing `lintLogic` closes that into a cycle whose
 * initialisation order depends on which module is entered first — the exact
 * `Cannot access '...' before initialization` the long comment above this
 * describes. `lintLogic` registers itself instead, the same way
 * `carryforward` already does, and nothing new imports anything.
 *
 * Unregistered (a deep import of this module alone, outside the package
 * barrel), the answer is "no" and the lint falls back to checking questions
 * only — what it did before this existed.
 */
type BareNameResolver = (def: SurveyDefinition, name: string, q?: Question) => boolean;
let bareNameResolver: BareNameResolver | null = null;
export function registerBareNameResolver(fn: BareNameResolver): void {
  bareNameResolver = fn;
}

/**
 * System sources (`{{date.today}}`, `{{random.int(1,10)}}`, `{{quota.Q.count}}`
 * …) — resolved by `systemPipes.ts`, which registers itself here on load for
 * the same reason the resolvers above do: it reads quotas, and quotas reach
 * `evaluate.ts`, which must not become an import of this module. Returns the
 * plain (unescaped) text, "" when the platform has no such value here.
 */
type SystemPipeResolver = (t: PipeToken, ctx: EvalContext) => string;
let systemPipeResolver: SystemPipeResolver | null = null;
export function registerSystemPipeResolver(fn: SystemPipeResolver): void {
  systemPipeResolver = fn;
}

/**
 * Piped text as PLAIN TEXT — for a value that is stored rather than shown
 * (an Embedded Data fixed value, document 15/10 item A). `resolvePiping`
 * produces HTML for a page: `Ben &amp; Jerry`, `<br>` between lines. A stored
 * value must be what the respondent's data actually is, so entities are
 * decoded and list markup becomes plain separators.
 */
export function resolvePipingText(text: string, ctx: EvalContext): string {
  if (!text || !text.includes("{{")) return text;
  return htmlToPlain(resolvePiping(text, ctx));
}

/** Rendered pipe output (escaped, maybe list markup) as the plain text it stands for. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/li>\s*<li>/gi, "\n")
    .replace(/<img\b[^>]*\bsrc="([^"]*)"[^>]*>/gi, "$1")
    .replace(/<\/?(?:ul|ol|li)>/gi, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export function resolvePiping(text: string, ctx: EvalContext): string {
  if (!text || !text.includes("{{")) return text;
  return text.replace(PIPE_TOKEN_RE, (_m, raw: string) => {
    try {
      const token = parsePipeBody(raw);
      if (token?.format === "image") return pipedImage(renderToken({ ...token, format: undefined }, ctx));
      return token ? renderToken(token, ctx) : "";
    } catch {
      return "";
    }
  });
}

/**
 * `{{ImageURL|image}}` — a piped URL shown as the picture it names (Prince 36).
 *
 * A URL parameter carried into Embedded Data is a string, and piped into text
 * it reads as text: "/api/media/…/Picture16.jpg". The `image` format renders
 * it as an <img> instead. The value arrives HTML-escaped (renderToken), which
 * is exactly right inside an attribute; only URLs that can only ever be a
 * picture are used — http(s), a site-relative path, an inline data:image —
 * anything else (javascript:, a bare word) stays plain text.
 */
function pipedImage(escapedUrl: string): string {
  const u = escapedUrl.trim();
  if (!u) return "";
  if (!/^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(u)) return u;
  return `<img class="rs-piped-image" src="${u.replace(/"/g, "&quot;")}" alt="">`;
}

/**
 * The set of option codes an answer represents, whatever its shape:
 * an array (multi / ranking), a scalar (single), or an object.
 *
 * Object answers come in two flavours — allocation and composite key their
 * entries BY option code, matrices key them by row code and store the chosen
 * option code as the value — so both sides of each entry count.
 */
function selectedCodes(value: unknown): Set<string> {
  if (value === null || value === undefined || value === "") return new Set();
  if (Array.isArray(value)) return new Set(value.map((c) => String(c)));
  if (typeof value === "object") {
    const out = new Set<string>();
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined || v === "") continue;
      out.add(k);
      if (Array.isArray(v)) v.forEach((x) => out.add(String(x)));
      else if (typeof v !== "object") out.add(String(v));
    }
    return out;
  }
  return new Set([String(value)]);
}

function renderToken(t: PipeToken, ctx: EvalContext): string {
  const joiner = t.joiner ?? ", ";
  const fmt = (parts: string[]) => formatPipeValues(parts, t.format, joiner);

  if (t.kind === "expr") {
    /*
     * The calc engine's one resolver — answers, calculated variables, embedded
     * data (`{{ed.X}}`), named expressions and the current loop — rather than
     * the flat answer map alone. And never a throw: a piped expression that
     * cannot be computed (a non-numeric field, an unknown name) reads as empty
     * text on the page; the reason is recorded where the test console shows it.
     */
    try {
      /*
       * A SYSTEM value inside the expression (2026-12-08): `{{expr: 20 - {{quota.Region.count}}}}`. The calc engine
       * knows answers, fields and calculations, not a quota's count or the date, so that token read as nothing and
       * the sum was 20 whatever the quota stood at. A system token is resolved first, here, by the same resolver the
       * page uses, and stands in the expression as the number or the quoted text it resolved to.
       */
      const body = t.ref.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, inner: string) => {
        if (!isSystemPipeRef(inner.split("|")[0])) return whole;
        const val = resolvePipingText(whole, ctx);
        return /^-?\d+(\.\d+)?$/.test(val.trim()) ? val.trim() : JSON.stringify(val);
      });
      const v = evaluateExpression(body, calcOptionsFor(ctx.def, ctx.state, ctx.loop));
      noteCalcOutcome(ctx.state, `{{expr:${t.ref}}}`);
      return v == null ? "" : escapeHtml(String(v));
    } catch (e) {
      noteCalcOutcome(ctx.state, `{{expr:${t.ref}}}`, e);
      return "";
    }
  }
  if (t.kind === "calc") {
    const v = ctx.state.calculated[t.ref];
    return v == null ? "" : escapeHtml(String(v));
  }
  if (t.kind === "embedded") {
    const v = ctx.state.embedded[t.ref];
    /*
     * `{{ed.RESPONSE_ID}}` and `{{ed.SURVEY_CODE}}` have been offered by the
     * redirect picker as "System" values since it existed, and nothing ever
     * wrote them: a completion link carried an empty id. A field the survey
     * itself captures under that name still wins.
     */
    if (v == null && t.ref === "RESPONSE_ID") return escapeHtml(ctx.state.sessionId ?? "");
    if (v == null && t.ref === "SURVEY_CODE") return escapeHtml(ctx.def.meta?.code ?? "");
    return v == null ? "" : escapeHtml(String(v));
  }
  if (t.kind === "system") {
    /*
     * A question coded like the namespace (`date`, `device`) is that question —
     * every survey that piped `{{date.label}}` before system sources existed
     * pipes exactly what it did.
     */
    const ns = t.ref.split(".")[0];
    if (getQuestionByCodeOrVar(ctx.def, ns) && /^[A-Za-z0-9_]+\.[A-Za-z_]+$/.test(t.ref)) {
      // exactly the question token the parser produced before system sources existed
      return renderToken({ ...t, kind: "question", ref: ns, property: t.ref.slice(ns.length + 1) as PipeToken["property"] }, ctx);
    }
    const v = systemPipeResolver ? systemPipeResolver(t, ctx) : "";
    return v === "" ? "" : fmt([escapeHtml(v)]);
  }
  if (t.kind === "loop") {
    const l = findLoopScope(ctx.loop, t.scope);
    if (!l) return "";
    const v = loopValue(l, t.ref || "label", ctx);
    // escaped like every other branch — this was the one pipe that was not,
    // and a reference column is programmer-entered text landing in HTML
    return v == null ? "" : escapeHtml(String(v));
  }

  const q = getQuestionByCodeOrVar(ctx.def, t.ref);
  /*
   * `{{brand.Category}}` — an OUTER loop addressed by its loopVar (§32). The
   * parser cannot tell a loopVar from a question code, so it parses this as a
   * question token; here, where the loop stack is known, a ref that is no
   * question but IS the name of a loop on the stack is the loop. A ref that is
   * neither renders "" exactly as an unknown question always has.
   */
  if (!q && t.kind === "question") {
    const scoped = findLoopScope(ctx.loop, t.ref);
    if (scoped) {
      // the "property" is whatever followed the dot — a reference column name
      // is not one of the question properties, and that is fine here
      const v = loopValue(scoped, String(t.property), ctx);
      return v == null ? "" : escapeHtml(String(v));
    }
  }
  if (!q) {
    // fall back to flat variable map (covers calculated & embedded by name)
    const flat = flattenVariables(ctx.def, ctx.state);
    const v = flat[t.ref];
    if (v == null) return "";
    // the joiner is escaped too — it lands in rendered HTML like any other text
    return Array.isArray(v)
      ? formatPipeValues(v.map((x) => escapeHtml(String(x))), t.format, escapeHtml(joiner))
      : escapeHtml(String(v));
  }

  // this iteration's answer first, then each enclosing iteration's, then the
  // survey-level one — the one rule for every loop-scoped read
  let value: unknown = lookupAnswer(ctx.state.answers, q.id, ctx.loop);

  /*
   * `{{Q1.other}}` / `{{Q1[97].other}}` — the text in one Other box, read
   * BEFORE the row-code narrowing below, because for this property the
   * bracket holds an option code rather than a row.
   */
  if (t.property === "other") {
    const flagged = otherOptions(q);
    /* `{{Q5[r9].other}}` on a grid names a ROW's box when r9 is a flagged row and not a flagged option */
    const rowBox = t.rowCode != null
      && !flagged.some((o) => String(o.code) === t.rowCode)
      && otherRows(q).some((r) => String(r.code) === t.rowCode);
    if (rowBox) return escapeHtml(otherTextFor(ctx.state, q, rowOtherCode(t.rowCode!), ctx.loop ?? null));
    if (!flagged.length) return "";
    const code = t.rowCode ?? String(flagged[0]!.code);
    return escapeHtml(otherTextFor(ctx.state, q, code, ctx.loop ?? null));
  }

  /* GRID CELLS (2026-11-07): `[row:column]`, `.row`, `.pair` — see pipingTokens.ts */
  if (t.rowCode != null && (t.property === "row" || t.property === "pair" || t.rowCode.includes(":"))) {
    const [rowKey, colKey] = t.rowCode.includes(":") ? [t.rowCode.slice(0, t.rowCode.indexOf(":")), t.rowCode.slice(t.rowCode.indexOf(":") + 1)] : [t.rowCode, undefined];
    const rowLabel = escapeHtml(plainLabel(rowLabelFor(q, rowKey)));
    if (t.property === "row") return rowLabel;
    const cell = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[rowKey] : undefined;
    let answer = "";
    if (cell != null && cell !== "") {
      if (colKey === undefined) answer = cellText(ctx.def, q, cell);
      else if (isPlainObject(cell)) answer = cellText(ctx.def, q, (cell as Record<string, unknown>)[colKey]);
      else if ((Array.isArray(cell) ? cell : [cell]).some((c) => String(c) === colKey)) answer = escapeHtml(plainLabel(columnLabelFor(q, colKey)));
    }
    if (t.property === "pair") return answer ? `${rowLabel} – ${answer}` : "";
    return answer;
  }
  if (t.rowCode != null && value && typeof value === "object" && !Array.isArray(value)) {
    value = (value as Record<string, unknown>)[t.rowCode];
  }

  // list properties are computed from the pipeline, not from the answer alone
  if (t.property === "displayed" || t.property === "remaining") {
    const shown = displayedResolver ? displayedResolver(q, ctx) : q.options;
    const selected = selectedCodes(value);
    const list =
      t.property === "displayed" ? shown : shown.filter((o) => !selected.has(String(o.code)));
    return fmt(list.map((o) => o.label));
  }
  /**
   * A COUNT IS A NUMBER, WHATEVER THE ANSWER IS.
   *
   * It sat below the `value == null` guard and above `codes = [value]`, so it
   * managed to be wrong in both directions at once: an unanswered question
   * piped "" — not a number at all — while a question holding an empty string
   * piped "1", counting a selection nobody made. Both are §3's "values must
   * not be converted into one another", seen from the counting side.
   *
   * Nothing selected is 0. One scalar answer is 1. An array is its length.
   */
  if (t.property === "count") {
    if (value == null || value === "") return "0";
    if (Array.isArray(value)) return String(value.length);
    if (typeof value === "object") return String(Object.values(value as Record<string, unknown>).filter((v) => v != null && v !== "").length);
    return "1";
  }
  if (value == null) return "";

  // a place: the address or "lat,lng"; {{Q1.lat}} / {{Q1.lng}} / {{Q1.address}} / {{Q1.city}} / {{Q1.radius}} for the parts
  if (q.type === "geo" && isGeoAnswer(value)) {
    const g = value;
    switch (t.property) {
      /* `isGeoAnswer` accepts any non-array object, so a stored coordinate can
         be a non-finite number — and `String(NaN)` is the word "NaN" in the
         middle of a sentence a respondent is reading */
      case "lat": return Number.isFinite(g.lat as number) ? String(round6(g.lat as number)) : "";
      case "lng": return Number.isFinite(g.lng as number) ? String(round6(g.lng as number)) : "";
      case "address": return escapeHtml(g.address?.formatted ?? "");
      case "city": return escapeHtml(g.address?.city ?? "");
      case "country": return escapeHtml(g.address?.country ?? "");
      case "radius": return g.radiusM == null ? "" : formatMetres(g.radiusM);
      default: return escapeHtml(geoText(g));
    }
  }

  /*
   * An interview pipes as what was SAID. `{{Q5}}` inside a follow-up probe
   * reads the transcript, which is the only part of the record a sentence
   * can be built from — a signed URL piped into a question would be both
   * meaningless and a leak.
   */
  if (q.type === "video_interview" && isInterviewAnswer(value)) {
    return escapeHtml(interviewText(value));
  }

  /**
   * A STRUCTURED ANSWER IS NOT A CODE, AND MUST NEVER BE STRINGIFIED AS ONE.
   *
   * Everything below this line treats the answer as a code or a list of codes.
   * The line that produced `codes` was
   *
   *     const codes = Array.isArray(value) ? value : [value];
   *
   * with no object guard, so a matrix, an allocation, a composite or a hotspot
   * answer — all of which are objects — was wrapped as a single "code" and
   * handed to `String()`. `{{Q1.value}}` on a matrix rendered the literal text
   * `[object Object]` into the question a respondent was reading, and so did
   * `.first`, `.last`, `.rank` and the default label branch for an array of
   * objects.
   *
   * An object answer has exactly one honest rendering — the per-row summary
   * that the default branch already built — so every property is routed to it
   * rather than each one growing its own guard. `.count` is above this and
   * already counts an object's filled entries, which is correct and stays.
   */
  const structured = !Array.isArray(value) && typeof value === "object";
  if (structured) {
    return fmt(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v != null && v !== "")
        .map(([r, v]) => `${rowLabelFor(q, r)}: ${cellText(ctx.def, q, v)}`),
    );
  }

  const codes = (Array.isArray(value) ? value : [value]).filter((c) => !isPlainObject(c));

  /**
   * WHAT A SELECTED "OTHER" PIPES.
   *
   * This is the bug the brief calls Others Specify piping. `{{Q1.other}}` has
   * always worked; what nobody could make work was `{{Q1}}` — the token every
   * researcher reaches for first, and the one the picker offers first. A
   * respondent who ticked Other and typed "Tesla Model Y" saw the next
   * question ask about "Other, please specify", because a selected code was
   * resolved to its option LABEL and an other-specify option's label is the
   * invitation to type, never the thing typed.
   *
   * So a flagged option resolves to the respondent's own words when there are
   * any. With an empty box it stays the label: the option IS selected, and
   * piping nothing would lose that fact — an empty box is handled by
   * `{{Q1.other}}`, whose whole contract (§3) is to give back exactly what is
   * in the box, `""` included.
   *
   * `.value` and `.code` are deliberately untouched: they are the stored
   * code, which is how a programmer distinguishes the four things an option
   * has — id, code, label, other text — and a piped code that silently became
   * free text would break every exported cross-break.
   */
  const labelOrOther = (c: unknown): string => {
    const opt = (q.options ?? []).find((o) => String(o.code) === String(c));
    if (opt && isOtherOption(opt)) {
      const text = otherTextFor(ctx.state, q, opt.code, ctx.loop ?? null).trim();
      if (text) return escapeHtml(text);
    }
    return labelFor(ctx.def, q, c);
  };

  switch (t.property) {
    case "value":
    case "code":
      return fmt(codes.map((c) => escapeHtml(String(c))));
    case "first":
      return labelOrOther(codes[0]);
    case "last":
      return labelOrOther(codes[codes.length - 1]);
    case "rank":
      return fmt(codes.map((c) => labelOrOther(c)));
    case "label":
    case "labels":
    default:
      return fmt(codes.map((c) => labelOrOther(c)));
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * One cell of a structured answer, as words.
 *
 * The row summary used to be `String(v)`, which is right for a scalar and
 * wrong for the two shapes a cell actually takes: a multi-select row holds an
 * ARRAY of codes (rendered `1,2`), and a composite or nested grid holds
 * another OBJECT (rendered `[object Object]`). It also piped the raw code
 * rather than the label, so a Likert matrix read "Speed: 4" where the
 * respondent had chosen "Very good".
 *
 * One level of nesting is resolved; anything deeper is summarised rather than
 * expanded, because a question's text is a sentence and not a data dump.
 */
function cellText(def: SurveyDefinition, q: Question, v: unknown): string {
  if (v == null || v === "") return "";
  if (Array.isArray(v)) return v.map((x) => cellText(def, q, x)).filter(Boolean).join(", ");
  if (isPlainObject(v)) {
    return Object.entries(v)
      .filter(([, x]) => x != null && x !== "")
      .map(([k, x]) => `${rowLabelFor(q, k)}: ${cellText(def, q, x)}`)
      .join("; ");
  }
  return labelFor(def, q, v);
}

/** Resolve an option label, following carry-forward to the source question
 *  when the question's own option list is dynamic. */
function labelFor(def: SurveyDefinition, q: Question, code: unknown): string {
  const seen = new Set<string>();
  let cur: Question | undefined = q;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    const opt = cur.options.find((o) => String(o.code) === String(code));
    if (opt) return opt.label;
    const row = cur.rows.find((r) => String(r.code) === String(code));
    if (row) return row.label;
    cur = cur.carryForward
      ? def.questions.find((x) => x.id === cur!.carryForward!.sourceQuestionId)
      : undefined;
  }
  // no matching definition label: the value is respondent-derived free text
  return code == null ? "" : escapeHtml(String(code));
}

/**
 * The label for one key of a structured answer.
 *
 * A grid keys its answer by ROW, but an allocation, a constant-sum and a
 * ranking key theirs by OPTION — so looking only at `q.rows` left those three
 * piping the bare code (`a: 60` for what the respondent saw as `Apple`).
 * Columns are checked last, for a cell grid keyed the other way about.
 */
/** a grid column's label: a matrix column (by id or code), else a scale option (the columns of a single / multi grid) */
function columnLabelFor(q: Question, colKey: string): string {
  const col = (q.columns as { id?: string; code?: string; label?: string }[] | undefined)?.find((c) => String(c.id) === colKey || String(c.code) === colKey);
  if (col?.label) return col.label;
  return q.options?.find((o) => String(o.code) === colKey)?.label ?? colKey;
}
const plainLabel = (s: string) => s.replace(/<[^>]*>/g, "").trim();

function rowLabelFor(q: Question, rowCode: string): string {
  const row = q.rows?.find((r) => String(r.code) === rowCode);
  if (row) return row.label;
  const opt = q.options?.find((o) => String(o.code) === rowCode);
  if (opt) return opt.label;
  const col = (q.columns as { code?: string; label?: string }[] | undefined)
    ?.find((c) => String(c.code) === rowCode);
  return col?.label ?? rowCode;
}

/**
 * Find unresolved / malformed tokens — used by Studio validation, live, as
 * someone types question text.
 *
 * A bare `{{NAME}}` parses as `kind: "question"` because that is the common
 * case, but the flat variable map a pipe actually resolves against carries
 * more than questions: calculations, embedded fields, `LISTFILL_*`,
 * `LOOP_*`, and a loop's own variable. This used to check only the question
 * list and so underlined every one of those as unknown — a warning on a
 * token that pipes correctly, which teaches a programmer to ignore the
 * warnings. `bareNameResolves` is the same predicate `lintSurveyLogic` uses,
 * so the two linters cannot disagree about what resolves.
 *
 * Pass `q` when the text belongs to a question: it is what lets `{{brand}}`
 * be recognised as the enclosing loop's variable for that question and not
 * for one outside it.
 */
export function lintPipingTokens(def: SurveyDefinition, text: string, q?: Question): string[] {
  const problems: string[] = [];
  for (const m of text.matchAll(PIPE_TOKEN_RE)) {
    const t = parsePipeBody(m[1], m[0]);
    if (!t) {
      problems.push(`Malformed piping token "${m[0]}"`);
      continue;
    }
    if (t.kind === "calc") {
      if (!(def.calculations ?? []).some((c) => c.targetVariable === t.ref)) {
        problems.push(`No calculation named "${t.ref}"`);
      }
      continue;
    }
    if (t.kind === "embedded") {
      /*
       * The catalog, not `def.embeddedData` — see `embeddedNames` in
       * lintLogic. The registry is empty in every survey the Studio has ever
       * produced, so checking it told programmers their own embedded fields
       * did not exist while they were typing.
       */
      if (t.ref !== "RESPONSE_ID" && t.ref !== "SURVEY_CODE" && !embeddedCatalog(def).some((e) => e.name === t.ref)) {
        problems.push(`No embedded data field named "${t.ref}"`);
      }
      continue;
    }
    if (t.kind === "system") {
      if (getQuestionByCodeOrVar(def, t.ref.split(".")[0])) continue; // a question of that code — see renderToken
      const problem = systemPipeProblem(t, def);
      if (problem) problems.push(problem);
      continue;
    }
    if (t.kind !== "question") continue;
    if (!getQuestionByCodeOrVar(def, t.ref) && !(bareNameResolver?.(def, t.ref, q) ?? false)) {
      problems.push(`Unknown piping reference "${t.ref}"`);
    }
  }
  return problems;
}

/**
 * AUTHOR HTML DRAWN AS HTML (audit 2026-10-30 D5): a survey's branding header / footer and a custom component's
 * HTML were piped and handed to `dangerouslySetInnerHTML` as written, so `<img src=x onerror=…>` ran on every
 * respondent's page. Piped values were already escaped; the template now goes through the same `sanitizeHtml` an
 * option label does — scripts, event handlers and javascript: URLs removed, inline styles and classes kept.
 */
export function resolveAuthorHtml(template: string | null | undefined, ctx: EvalContext): string {
  return sanitizeHtml(resolvePiping(template ?? "", ctx));
}
