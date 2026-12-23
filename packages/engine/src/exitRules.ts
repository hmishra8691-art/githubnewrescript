import type { Condition, ExitRule, SurveyDefinition } from "@rescript/schema";
import { evaluateCondition } from "./evaluate.js";
import { resolveUrlTemplate, validateRedirectUrl } from "./redirect.js";
import { vendorExit, VENDOR_SOURCE_PARAM } from "./vendorSetup.js";
import type { ResponseState } from "./state.js";
import type { QuotaCounts } from "./quotas.js";

/**
 * WHERE A RESPONDENT GOES WHEN THE SURVEY ENDS (2026-12-25).
 *
 * One function decides it, `resolveExit`, and the flow engine calls it at every end (a completed interview, a
 * screen-out, a full quota, a termination). The Studio calls the same function to show and to try the routing, so
 * what the screen says is what a respondent gets.
 *
 * THE ORDER, and it is the whole of the conflict handling:
 *
 *   1. the survey's REDIRECT RULES (`def.exitRules`), top to bottom: the first that is switched on, is for this
 *      way of leaving (and, for a full quota, for the quota that was full), whose condition holds for this
 *      respondent, and whose link is a usable web address
 *   2. the respondent's VENDOR'S own link for this way of leaving (vendorSetup.ts), if they came from a vendor
 *   3. what the END ITSELF says: the over-quota link of the quota check, the link on the end element
 *   4. nothing: the end message is shown
 *
 * A rule is never a quota action and a quota action is never a rule. A full quota still ends or redirects by its
 * own setting; a rule can be written FOR that outcome ("when the Gender quota is full and the vendor is A, go
 * here"), and then it outranks the quota's own link because it is the more specific instruction. With no rule for
 * it, a full quota does exactly what it did before.
 *
 * NOT AN EXIT, and never touched: a Redirect element in the flow and a skip rule that jumps to an address. Those
 * are the survey's own routing mid-interview; the flow does not ask this function about them.
 *
 * SAFETY. A rule's link is used only if, after its values are filled in, it is an absolute http(s) address with a
 * host. Anything else (javascript:, data:, a bare path, an empty result because the value was missing) is treated
 * as "this rule has no usable link" and the next rule is tried, so a missing value can never send a respondent to
 * a broken or hostile address.
 */

export type ExitStatus = "complete" | "screened" | "quota_full" | "terminated";
export const EXIT_STATUSES: ExitStatus[] = ["complete", "screened", "quota_full", "terminated"];
export const EXIT_STATUS_WORDS: Record<ExitStatus, string> = { complete: "Completed", screened: "Screened out", quota_full: "Quota full", terminated: "Terminated" };

export interface ExitDecision {
  url: string | undefined;
  by: "rule" | "vendor" | "survey" | "none";
  ruleId?: string;
  /** in words, for the test console and the Studio's "try it" */
  why: string;
  /** rules that applied to this respondent but whose link could not be used, with the reason: shown, never silently skipped */
  skipped: { ruleId: string; why: string }[];
}

type RuleDef = Pick<SurveyDefinition, "panels" | "quotas" | "questions"> & Partial<SurveyDefinition>;

/** An address a respondent may be sent to: absolute, http or https, with a host, and nothing a browser would run. */
export function safeExitUrl(url: string | null | undefined): string | null {
  const raw = String(url ?? "").trim();
  if (!/^https?:\/\//i.test(raw) || /[\s<>"'`\\]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname || u.username || u.password) return null;
    return raw;
  } catch { return null; }
}

export interface ExitInput { status: string | null | undefined; current?: string | null; quotaFull?: readonly string[]; quotaCounts?: QuotaCounts }

export function resolveExit(def: RuleDef, state: Pick<ResponseState, "embedded" | "sessionId"> & Partial<ResponseState>, input: ExitInput): ExitDecision {
  const status = EXIT_STATUSES.includes(input.status as ExitStatus) ? (input.status as ExitStatus) : null;
  const skipped: ExitDecision["skipped"] = [];
  if (status) {
    for (const rule of def.exitRules ?? []) {
      if (rule.enabled === false) continue;
      if (rule.outcomes?.length && !rule.outcomes.includes(status)) continue;
      if (rule.quotaIds?.length && (status !== "quota_full" || !rule.quotaIds.some((q) => input.quotaFull?.includes(q)))) continue;
      const ctx = { def: def as SurveyDefinition, state: state as ResponseState, ...(input.quotaCounts ? { quotaCounts: input.quotaCounts } : {}) };
      let holds = true;
      if (rule.when) { try { holds = evaluateCondition(rule.when as Condition, ctx); } catch { holds = false; } }
      if (!holds) continue;
      let filled = "";
      try { filled = rule.url.includes("{{") ? resolveUrlTemplate(rule.url, { ...ctx, loop: null } as never) : rule.url; } catch { filled = ""; }
      const url = safeExitUrl(filled);
      if (!url) { skipped.push({ ruleId: rule.id, why: `${ruleName(rule)} applies, but its link is not a usable web address${filled && filled !== rule.url ? " once its values are filled in" : ""}` }); continue; }
      return { url, by: "rule", ruleId: rule.id, why: `redirect rule ${ruleName(rule)}`, skipped };
    }
  }
  /* no rule: exactly what happened before there were rules */
  const cur = input.current?.trim() ? input.current : undefined;
  if (def.panels?.length) {
    const v = vendorExit(def as Pick<SurveyDefinition, "panels">, state as { embedded: Record<string, unknown>; sessionId?: string }, input.status, cur);
    if (v.vendor) return { url: v.url, by: v.url && v.url !== cur ? "vendor" : v.url ? "survey" : "none", why: v.why, skipped };
  }
  return cur ? { url: cur, by: "survey", why: status === "quota_full" ? "the quota's own over-quota link" : "the link on the end of the survey", skipped } : { url: undefined, by: "none", why: "no redirect: the end message is shown", skipped };
}
const ruleName = (r: Pick<ExitRule, "name" | "id">) => (r.name?.trim() ? `“${r.name.trim()}”` : "(unnamed)");

/* ------------------------------------------------------------ writing a rule without writing a condition */

/** What a rule can ask about a respondent, as the screen offers it. */
export interface ExitField { key: string; label: string; group: "Vendor" | "Hidden values" | "Questions"; values: { value: string; label: string }[]; /** the source the condition reads */ source: { kind: "embedded" | "question"; ref: string } }

export function exitFields(def: RuleDef): ExitField[] {
  const out: ExitField[] = [];
  const vendors = (def.panels ?? []).filter((p) => p.enabled !== false);
  if (vendors.length) out.push({ key: "vendor", label: "Sample vendor", group: "Vendor", values: vendors.map((p) => ({ value: p.key, label: p.label || p.key })), source: { kind: "embedded", ref: VENDOR_SOURCE_PARAM } });
  for (const e of def.embeddedData ?? []) if (e.name !== VENDOR_SOURCE_PARAM || !vendors.length) out.push({ key: `embedded:${e.name}`, label: e.label ? `${e.name} — ${e.label}` : e.name, group: "Hidden values", values: [], source: { kind: "embedded", ref: e.name } });
  for (const q of def.questions ?? []) {
    const options = (q.options ?? []).map((o) => ({ value: String(o.code), label: String(o.label ?? o.code).replace(/<[^>]*>/g, " ").trim() }));
    if (options.length && (q.type === "single_select" || q.type === "dropdown")) out.push({ key: `question:${q.id}`, label: `${q.code} — ${String(q.text ?? "").replace(/<[^>]*>/g, " ").trim().slice(0, 60)}`, group: "Questions", values: options, source: { kind: "question", ref: q.id } });
  }
  return out;
}

/** "this value is one of these": the one condition a rule's "who" is, written with the existing operators. Empty values = no condition (everyone). */
export function exitCondition(field: Pick<ExitField, "source">, values: readonly string[]): Condition | undefined {
  const list = [...new Set(values.map((v) => String(v).trim()).filter(Boolean))];
  if (!list.length) return undefined;
  const source = { kind: field.source.kind, ref: field.source.ref };
  return (list.length === 1 ? { type: "rule", source, operator: "eq", value: list[0] } : { type: "rule", source, operator: "in", value: list }) as Condition;
}

/** Read a rule's "who" back: the field and values when it is the one-sentence form, "advanced" when someone wrote something else in the definition. */
export function readExitCondition(def: RuleDef, when: Condition | undefined | null): { kind: "everyone" } | { kind: "simple"; fieldKey: string; values: string[] } | { kind: "advanced" } {
  if (!when) return { kind: "everyone" };
  if (when.type !== "rule" || (when.operator !== "eq" && when.operator !== "in")) return { kind: "advanced" };
  const src = when.source as { kind?: string; ref?: string } & Record<string, unknown>;
  for (const k of Object.keys(src)) if (k !== "kind" && k !== "ref" && src[k] !== undefined && src[k] !== null) return { kind: "advanced" };
  const field = exitFields(def).find((f) => f.source.kind === src.kind && f.source.ref === src.ref);
  if (!field) return { kind: "advanced" };
  const raw = when.operator === "in" ? when.value : [when.value];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" && typeof v !== "number")) return { kind: "advanced" };
  return { kind: "simple", fieldKey: field.key, values: raw.map(String) };
}

/* ------------------------------------------------------------ checks before fieldwork */

export interface ExitRuleCheck { ruleId: string | null; level: "problem" | "warning"; message: string }

export function checkExitRules(def: RuleDef): ExitRuleCheck[] {
  const out: ExitRuleCheck[] = [];
  const rules = def.exitRules ?? [];
  const quotaIds = new Set((def.quotas ?? []).map((q) => q.id));
  const declared = new Set((def.embeddedData ?? []).map((e) => e.name));
  const vendors = new Map((def.panels ?? []).map((p) => [p.key, p] as const));
  const seen = new Set<string>();
  rules.forEach((r, i) => {
    const name = ruleName(r);
    if (seen.has(r.id)) out.push({ ruleId: r.id, level: "problem", message: `Two rules share an id (${r.id}).` });
    seen.add(r.id);
    const v = validateRedirectUrl(r.url ?? "", def as never);
    if (!v.ok) out.push({ ruleId: r.id, level: "problem", message: `${name}: ${v.error ?? "the link is not valid"}. Until it is fixed this rule sends nobody anywhere and the next rule is tried.` });
    else if (v.warning) out.push({ ruleId: r.id, level: "warning", message: `${name}: ${v.warning}.` });
    for (const q of r.quotaIds ?? []) if (!quotaIds.has(q)) out.push({ ruleId: r.id, level: "problem", message: `${name} names a quota that no longer exists, so it can never apply.` });
    if (r.quotaIds?.length && r.outcomes?.length && !r.outcomes.includes("quota_full")) out.push({ ruleId: r.id, level: "problem", message: `${name} names a quota but is not for “Quota full”, so it can never apply.` });
    const simple = readExitCondition(def, r.when);
    if (simple.kind === "simple" && !simple.values.length) out.push({ ruleId: r.id, level: "problem", message: `${name} has no value chosen for who it is for, so it applies to nobody.` });
    const src = r.when && r.when.type === "rule" ? (r.when.source as { kind?: string; ref?: string }) : null;
    if (src?.kind === "embedded" && src.ref && src.ref !== VENDOR_SOURCE_PARAM && !declared.has(src.ref)) out.push({ ruleId: r.id, level: "warning", message: `${name} reads “${src.ref}”, which is not among the survey's hidden values. Unless the survey link carries it and the survey captures it, the rule never applies.` });
    if (simple.kind === "simple" && simple.fieldKey === "vendor") for (const key of simple.values) {
      const p = vendors.get(key);
      if (!p) out.push({ ruleId: r.id, level: "problem", message: `${name} is for a vendor (“${key}”) that is not on this study.` });
      else if (p.signing?.algorithm && p.signing.algorithm !== "none") out.push({ ruleId: r.id, level: "warning", message: `${name}: ${p.label} signs its end links. A respondent this rule redirects leaves without that signature, so the vendor may not count them.` });
    }
    /* a rule for everyone hides every later rule for the same ways of leaving */
    if (r.enabled !== false && !r.when && !r.quotaIds?.length) {
      const hides = rules.slice(i + 1).filter((x) => x.enabled !== false && (!r.outcomes?.length || (x.outcomes?.length && x.outcomes.every((o) => r.outcomes!.includes(o)))));
      if (hides.length) out.push({ ruleId: r.id, level: "warning", message: `${name} is for everyone, so ${hides.length === 1 ? `the rule below it (${ruleName(hides[0])})` : `the ${hides.length} rules below it`} can never apply. Move it to the bottom.` });
    }
  });
  return out;
}

/** Move a rule to another place in the order (priority). Returns a new list. */
export function moveExitRule(rules: readonly ExitRule[], from: number, to: number): ExitRule[] {
  const out = [...rules];
  if (from < 0 || from >= out.length) return out;
  const [r] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, r);
  return out;
}
