import type { Question, SurveyDefinition } from "@rescript/schema";
import { verificationOf } from "./verification.js";

/**
 * RESPONDENT VERIFICATION FROM INTELLIGENT MODE (2026-12-10) — the two things about one question that the quality
 * settings (`set_quality_settings`) and the link's settings (`set_deployment`) do not cover:
 *
 *   set_verification      {target, on?, kind? typed|count, onFail? block|flag}
 *       makes an open-text question a verification question ("type the word shown", "count the shapes"), or with
 *       on:false makes it an ordinary question again. `block` keeps the page until it is done right; `flag` lets the
 *       interview go on and records the failure (conditions read it as the behaviour value `verified`).
 *
 *   set_attention_check   {target, on?, kind? explicit|instruction|trap|reverse|repeat|knowledge, expected: [codes],
 *                          paired? (for repeat: the earlier question)}
 *       marks a choice question as an attention check: the codes that pass (for `trap`, the codes that FAIL). A miss
 *       becomes an explained flag in the quality review. It never stops a respondent by itself.
 *
 * Branching on what the survey knows about the respondent needs no action of its own: any condition may read the
 * behaviour values human_score, fraud_score, duplicate, duplicate_score, verified, channel and language.
 */
export type SecurityAction =
  | { op: "set_verification"; target: string; on: boolean; kind?: "typed" | "count"; onFail?: "block" | "flag" }
  | { op: "set_attention_check"; target: string; on: boolean; kind?: "explicit" | "instruction" | "trap" | "reverse" | "repeat" | "knowledge"; expected?: (string | number)[]; paired?: string };
export const SECURITY_ACTION_OPS = ["set_verification", "set_attention_check"] as const;

const ATTENTION_KINDS = ["explicit", "instruction", "trap", "reverse", "repeat", "knowledge"] as const;
const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");

export function coerceSecurityAction(op: string, o: Record<string, unknown>): SecurityAction | string {
  const target = text(o.target ?? o.question, 120);
  if (!target) return `${op} needs target (a question code)`;
  const on = o.on === undefined ? true : o.on === true || o.on === "true";
  if (op === "set_verification") {
    if (o.kind !== undefined && o.kind !== "typed" && o.kind !== "count") return "set_verification kind must be typed | count";
    if (o.onFail !== undefined && o.onFail !== "block" && o.onFail !== "flag") return "set_verification onFail must be block | flag";
    return { op: "set_verification", target, on, ...(o.kind ? { kind: o.kind as "typed" | "count" } : {}), ...(o.onFail ? { onFail: o.onFail as "block" | "flag" } : {}) };
  }
  if (o.kind !== undefined && !(ATTENTION_KINDS as readonly string[]).includes(String(o.kind))) return `set_attention_check kind must be ${ATTENTION_KINDS.join(" | ")}`;
  const expected = Array.isArray(o.expected) ? (o.expected as unknown[]).filter((x) => typeof x === "string" || typeof x === "number").slice(0, 50) as (string | number)[] : o.expected !== undefined && (typeof o.expected === "string" || typeof o.expected === "number") ? [o.expected] : undefined;
  if (on && !expected?.length && o.kind !== "repeat") return "set_attention_check needs expected: the option codes that pass (for kind trap, the codes that fail)";
  const paired = text(o.paired ?? o.pairedQuestion, 120);
  if (on && o.kind === "repeat" && !paired) return "set_attention_check kind repeat needs paired: the earlier question it must agree with";
  return { op: "set_attention_check", target, on, ...(o.kind ? { kind: o.kind as (typeof ATTENTION_KINDS)[number] } : {}), ...(expected ? { expected } : {}), ...(paired ? { paired } : {}) };
}

export interface SecurityEnv { question(ref: string): Question | undefined }
type Out = { description: string; destructive?: string; warnings: string[]; touched: string[] };

export function applySecurityAction(def: SurveyDefinition, a: SecurityAction, env: SecurityEnv): Out {
  const q = env.question(a.target);
  if (!q) throw new Error(`${a.op}: there is no question “${a.target}”`);
  const warnings: string[] = [];
  if (a.op === "set_verification") {
    const settings = q.settings as Record<string, unknown>;
    if (!a.on) {
      const had = !!verificationOf(q);
      delete settings.verification;
      return { description: `${q.code}: no longer a verification question`, ...(had ? { destructive: `${q.code} stops verifying respondents` } : {}), warnings, touched: [q.id] };
    }
    if (q.type !== "open_text" && q.type !== "long_text") throw new Error(`set_verification: ${q.code} is a ${q.type} question — a verification question is an open-text question (add one, then set it)`);
    const kind = a.kind ?? "typed", onFail = a.onFail ?? "block";
    settings.verification = { kind, onFail };
    if (onFail === "block") q.required = true;
    if ((q.options ?? []).length) warnings.push(`${q.code} has options; a verification question uses only its text field`);
    return { description: `${q.code}: a verification question — ${kind === "count" ? "count the shapes in a picture" : "type the word shown in a picture"}; a wrong answer ${onFail === "block" ? "keeps the page" : "is recorded and the interview goes on"}`, warnings, touched: [q.id] };
  }
  if (!a.on) {
    const had = !!(q as { attentionCheck?: unknown }).attentionCheck;
    delete (q as { attentionCheck?: unknown }).attentionCheck;
    return { description: `${q.code}: no longer an attention check`, ...(had ? { destructive: `${q.code} is no longer scored as an attention check` } : {}), warnings, touched: [q.id] };
  }
  const kind = a.kind ?? "explicit";
  const codes = new Set((q.options ?? []).map((o) => String(o.code)));
  const expected = (a.expected ?? []).map((c) => { const plainLabel = (t: string) => t.replace(/<[^>]*>/g, "").trim().toLowerCase(); const hit = (q.options ?? []).find((o) => String(o.code) === String(c)) ?? (q.options ?? []).find((o) => plainLabel(o.label) === plainLabel(String(c))); return hit ? hit.code : c; });
  const unknown = expected.filter((c) => codes.size > 0 && !codes.has(String(c)));
  if (unknown.length) throw new Error(`set_attention_check: ${q.code} has no option with the code or label ${unknown.map((c) => `“${c}”`).join(", ")}`);
  if (kind !== "repeat" && !codes.size) throw new Error(`set_attention_check: ${q.code} has no options — an attention check is judged against option codes`);
  let pairedQuestionId: string | undefined;
  if (a.paired) { const p = env.question(a.paired); if (!p) throw new Error(`set_attention_check: there is no question “${a.paired}” to pair with`); pairedQuestionId = p.id; }
  (q as { attentionCheck?: unknown }).attentionCheck = { kind, expected, ...(pairedQuestionId ? { pairedQuestionId } : {}), severity: "high", riskPoints: 25, qualityPenalty: 20 };
  if (!def.quality?.enabled) warnings.push("quality checks are switched off for this survey — switch them on (set_quality_settings enabled true) for the attention check to be scored");
  return { description: `${q.code}: an attention check (${kind}) — ${kind === "trap" ? "failing" : "passing"} answer${expected.length === 1 ? "" : "s"} ${expected.map((c) => `“${c}”`).join(", ") || "as its paired question"}`, warnings, touched: [q.id] };
}

export function describeSecurityAction(a: SecurityAction): string {
  if (a.op === "set_verification") return a.on ? `Make ${a.target} a verification question (${a.kind ?? "typed"}; a wrong answer ${(a.onFail ?? "block") === "block" ? "keeps the page" : "is flagged"})` : `Make ${a.target} an ordinary question again`;
  return a.on ? `Mark ${a.target} as an attention check (${a.kind ?? "explicit"})` : `Stop scoring ${a.target} as an attention check`;
}
