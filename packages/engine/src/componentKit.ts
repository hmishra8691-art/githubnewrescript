import { ComponentKit, COMPONENT_KIT_FORMAT, type KitAnswer, type KitField, type KitProp, type KitUse, type Question } from "@rescript/schema";
import { codeGate } from "./codeGate.js";

/**
 * THE CUSTOM QUESTION KIT (Level 5 roadmap P9, Phase 3 — 2026-12-03; the format: schema componentKit.ts).
 *
 *   parseKit            a kit file's text → the kit, or why it is not one
 *   checkKit            everything that can be known without running it: the code check a Custom Component's
 *                       script passes before it runs, the properties the script reads against the ones declared,
 *                       the answer declaration, and every sample answer against it
 *   resolveKitProps     a programmer's values for the properties: defaults filled, types and ranges checked
 *   installKit          the question with the kit put in: markup, script, style, the property values and the
 *                       answer declaration (limits bound to a property become numbers)
 *   kitInstallState     is this question's code still the kit's, or was it edited after it was installed
 *   kitFromQuestion     a hand-written Custom Component as a kit file, to reuse elsewhere
 *   checkKitAnswer      a stored value against the declaration: the engine refuses what does not fit
 *                       (scriptWrites.ts), on the respondent's path and on the server's replay alike
 *   kitColumns          the data columns the declaration implies (variables.ts declares them, flatten.ts writes
 *                       them): a number, a coded value, one 0/1 column per code, one column per field
 *
 * A kit's code runs exactly where a Custom Component's does (the sandboxed frame); a kit adds no new way to run
 * code and no new permission. Pure functions; nothing is stored here.
 */
export interface KitProblem { level: "error" | "warning"; message: string }
export type PropValues = Record<string, string | number | boolean>;

export function parseKit(text: string): { ok: true; kit: ComponentKit } | { ok: false; problems: string[] } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { ok: false, problems: [`This is not a kit file: it is not JSON (${(e as Error).message}).`] }; }
  if (!raw || typeof raw !== "object" || (raw as { format?: unknown }).format !== COMPONENT_KIT_FORMAT) return { ok: false, problems: [`This is not a kit file: its "format" is not "${COMPONENT_KIT_FORMAT}".`] };
  const r = ComponentKit.safeParse(raw);
  if (!r.success) return { ok: false, problems: r.error.issues.slice(0, 12).map((i) => `${i.path.join(".") || "the kit"}: ${i.message}`) };
  return { ok: true, kit: r.data };
}

const dup = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** the names read as `api.props.NAME` in a script */
export function propsReadBy(js: string): string[] {
  const out = new Set<string>();
  for (const m of js.matchAll(/\bapi\s*\.\s*props\s*\.\s*([A-Za-z_]\w*)/g)) out.add(m[1]!);
  for (const m of js.matchAll(/\b(?:var|let|const)\s+(\w+)\s*=\s*api\s*\.\s*props\b(?!\s*\.)/g)) for (const n of js.matchAll(new RegExp(`\\b${m[1]}\\s*\\.\\s*([A-Za-z_]\\w*)`, "g"))) out.add(n[1]!);
  return [...out];
}

function propDefaultProblem(p: KitProp): string | null {
  if (p.type === "choice" && !(p.choices?.length)) return `Property "${p.key}" is a choice with nothing to choose from.`;
  if (p.default === undefined) return null;
  if (p.type === "number" && !isNum(p.default)) return `Property "${p.key}" is a number; its default is not.`;
  if (p.type === "boolean" && typeof p.default !== "boolean") return `Property "${p.key}" is yes/no; its default is not.`;
  if (p.type === "text" && typeof p.default !== "string") return `Property "${p.key}" is text; its default is not.`;
  if (p.type === "choice" && !p.choices!.includes(String(p.default))) return `Property "${p.key}"'s default "${String(p.default)}" is not one of its choices.`;
  if (p.type === "number" && isNum(p.default) && ((p.min !== undefined && p.default < p.min) || (p.max !== undefined && p.default > p.max))) return `Property "${p.key}"'s default is outside its own range.`;
  return null;
}

function answerProblems(kit: ComponentKit): string[] {
  const a = kit.answer, out: string[] = [];
  const codes = (cs: { code: string | number }[] | undefined, where: string) => {
    if (!cs?.length) { out.push(`${where} stores a code and declares none.`); return; }
    const d = dup(cs.map((c) => String(c.code)));
    if (d.length) out.push(`${where} declares the code ${d.join(", ")} more than once.`);
  };
  const bound = (b: number | string | undefined, name: string) => {
    if (typeof b !== "string") return;
    const p = kit.props.find((x) => x.key === b.slice(5));
    if (!p) out.push(`The answer's ${name} is bound to the property "${b.slice(5)}", which the kit does not declare.`);
    else if (p.type !== "number") out.push(`The answer's ${name} is bound to "${p.key}", which is not a number property.`);
    else if (p.default === undefined && !p.required) out.push(`The answer's ${name} is bound to "${p.key}", which has no default and is not required: the limit could be missing.`);
  };
  if (a.kind === "number") { bound(a.min, "minimum"); bound(a.max, "maximum"); if (isNum(a.min) && isNum(a.max) && a.min > a.max) out.push("The answer's minimum is above its maximum."); }
  if (a.kind === "choice" || a.kind === "choices") codes(a.codes, "The answer");
  if (a.kind === "record") {
    if (!a.fields?.length) out.push("The answer is a record and declares no fields.");
    const d = dup((a.fields ?? []).map((f) => f.key.toLowerCase()));
    if (d.length) out.push(`The answer declares the field ${d.join(", ")} more than once.`);
    for (const f of a.fields ?? []) if (f.kind === "choice") codes(f.codes, `Field "${f.key}"`);
  }
  return out;
}

export function checkKit(kit: ComponentKit): { ok: boolean; problems: KitProblem[] } {
  const problems: KitProblem[] = [];
  const err = (message: string) => problems.push({ level: "error", message });
  const warn = (message: string) => problems.push({ level: "warning", message });

  const gate = codeGate(kit.js, "component");
  for (const e of gate.errors) err(`The script would be refused: ${e}`);
  if (!kit.js.trim()) err("The kit has no script, so it can never store an answer.");
  else if (!/\bapi\s*\.\s*setValue\s*\(/.test(kit.js)) warn("The script never calls api.setValue, so the question will store nothing.");
  if (!kit.html.trim() && !/createElement/.test(kit.js)) warn("The kit has no markup and its script creates none: the respondent would see nothing.");
  if (/<script\b/i.test(kit.html)) err("The markup contains a <script> tag. Code belongs in the kit's script; markup is cleaned before it is shown and the tag would be removed.");
  if (/\son\w+\s*=/i.test(kit.html)) warn("The markup has an inline event handler (onclick=…). It is removed before the markup is shown; attach the handler in the script.");

  for (const d of dup(kit.props.map((p) => p.key))) err(`The property "${d}" is declared more than once.`);
  for (const p of kit.props) { const m = propDefaultProblem(p); if (m) err(m); if (p.required && p.default === undefined && p.type !== "boolean") warn(`Property "${p.key}" is required and has no default: a question cannot use the kit until it is filled in.`); }
  const read = propsReadBy(kit.js), declared = new Set(kit.props.map((p) => p.key));
  for (const r of read) if (!declared.has(r)) err(`The script reads api.props.${r}, which the kit does not declare.`);
  for (const p of kit.props) if (!read.includes(p.key) && !`${kit.answer.min ?? ""}${kit.answer.max ?? ""}`.includes(`prop:${p.key}`) && !new RegExp(`\\{\\{\\s*${p.key}\\s*\\}\\}`).test(kit.html)) warn(`Property "${p.key}" is declared and nothing uses it.`);

  for (const m of answerProblems(kit)) err(m);

  /* the samples, against the declaration as a question with the default properties would carry it */
  if (!problems.some((p) => p.level === "error")) {
    const r = resolveKitProps(kit, {});
    const answer = resolveAnswer(kit.answer, r.props);
    if (!kit.samples?.length) warn("The kit has no sample answers, so nothing shows that the declared answer is what the script stores.");
    (kit.samples ?? []).forEach((s, i) => { const c = checkKitAnswer(answer, s); if (!c.ok) err(`Sample answer ${i + 1} does not fit the declared answer: ${c.reason}`); });
  }
  return { ok: !problems.some((p) => p.level === "error"), problems };
}

/** a programmer's values for a kit's properties: defaults filled in, each value made its declared type and checked */
export function resolveKitProps(kit: Pick<ComponentKit, "props">, given: Record<string, unknown>): { props: PropValues; problems: string[] } {
  const props: PropValues = {}, problems: string[] = [];
  for (const p of kit.props) {
    const raw = given[p.key];
    const blank = raw === undefined || raw === null || raw === "";
    if (blank) {
      if (p.default !== undefined) props[p.key] = p.default;
      else if (p.type === "boolean") props[p.key] = false;
      else if (p.required) problems.push(`${p.label} is required.`);
      continue;
    }
    if (p.type === "number") {
      const n = typeof raw === "number" ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) { problems.push(`${p.label} must be a number.`); continue; }
      if (p.min !== undefined && n < p.min) { problems.push(`${p.label} must be at least ${p.min}.`); continue; }
      if (p.max !== undefined && n > p.max) { problems.push(`${p.label} must be at most ${p.max}.`); continue; }
      props[p.key] = n;
    } else if (p.type === "boolean") props[p.key] = raw === true || raw === "true" || raw === 1 || raw === "1" || raw === "yes";
    else if (p.type === "choice") { if (!p.choices?.includes(String(raw))) problems.push(`${p.label} must be one of: ${(p.choices ?? []).join(", ")}.`); else props[p.key] = String(raw); }
    else props[p.key] = String(raw).slice(0, 2000);
  }
  for (const k of Object.keys(given)) if (!kit.props.some((p) => p.key === k)) problems.push(`The kit has no property called "${k}".`);
  return { props, problems };
}

/** limits bound to a property ("prop:max") become that property's number */
export function resolveAnswer(answer: KitAnswer, props: PropValues): KitAnswer {
  const b = (v: number | string | undefined): number | undefined => (typeof v === "string" ? (isNum(props[v.slice(5)]) ? (props[v.slice(5)] as number) : undefined) : v);
  const out: KitAnswer = { ...answer };
  const min = b(answer.min), max = b(answer.max);
  if (min === undefined) delete out.min; else out.min = min;
  if (max === undefined) delete out.max; else out.max = max;
  return out;
}

/** a short, stable mark of the code as installed */
export function kitFingerprint(html: string | undefined, js: string | undefined, css: string | undefined): string {
  const s = `${html ?? ""}\u0000${js ?? ""}\u0000${css ?? ""}`;
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b + c, 0x85ebca6b) >>> 0; b ^= b >>> 13; }
  return `${a.toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
}

/** `{{key}}` in the markup is the property's value, escaped (text only: a property never becomes markup) */
function fillMarkup(html: string, props: PropValues): string {
  const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  return html.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g, (all, k: string) => (k in props ? esc(props[k]) : all));
}

/**
 * The question with the kit put in. Refused when the kit does not pass its check, the question is not a Custom
 * Component, or a property value is wrong; nothing is changed then.
 */
export function installKit<Q extends Question>(q: Q, kit: ComponentKit, given: Record<string, unknown> = {}): { ok: true; question: Q; notes: string[] } | { ok: false; problems: string[] } {
  if (q.type !== "custom_component") return { ok: false, problems: [`${q.code} is not a Custom component question. Add one, then put the kit in it.`] };
  const check = checkKit(kit);
  if (!check.ok) return { ok: false, problems: check.problems.filter((p) => p.level === "error").map((p) => p.message) };
  const r = resolveKitProps(kit, given);
  if (r.problems.length) return { ok: false, problems: r.problems };
  const html = fillMarkup(kit.html, r.props);
  const notes: string[] = [];
  const had = (q.customJs ?? "").trim() || (q.customHtml ?? "").trim();
  if (q.kit && q.kit.id === kit.id && q.kit.version !== kit.version) notes.push(`${kit.name} goes from version ${q.kit.version} to ${kit.version}.`);
  else if (q.kit && q.kit.id !== kit.id) notes.push(`${q.kit.name} is replaced by ${kit.name}.`);
  else if (had && !q.kit) notes.push("The component code this question had is replaced by the kit's.");
  if (q.kit && JSON.stringify(q.kit.answer) !== JSON.stringify(resolveAnswer(kit.answer, r.props))) notes.push("The answer this question stores changes, so its data columns change. Answers already collected stay as they were stored.");
  const use: KitUse = { id: kit.id, name: kit.name, version: kit.version, props: r.props, answer: resolveAnswer(kit.answer, r.props), fingerprint: kitFingerprint(html, kit.js, kit.css) };
  const question = { ...q, customHtml: html, customJs: kit.js, kit: use } as Q;
  if (kit.css?.trim()) question.customCss = kit.css; else delete question.customCss;
  return { ok: true, question, notes };
}

/** is the question's code still what the kit installed */
export function kitInstallState(q: Question): "none" | "as_installed" | "edited" {
  if (!q.kit) return "none";
  if (!q.kit.fingerprint) return "as_installed";
  return kitFingerprint(q.customHtml, q.customJs, q.customCss) === q.kit.fingerprint ? "as_installed" : "edited";
}

/** a Custom Component as a kit file. Its properties are not recoverable from installed code, so a kit made from a kit keeps the values as defaults */
export function kitFromQuestion(q: Question, meta: { id: string; name: string; version?: string; description?: string; author?: string; answer?: KitAnswer }): ComponentKit {
  const answer = meta.answer ?? q.kit?.answer ?? { kind: "text" as const };
  return ComponentKit.parse({
    format: COMPONENT_KIT_FORMAT, formatVersion: 1,
    id: meta.id, name: meta.name, version: meta.version ?? "1.0",
    ...(meta.description ? { description: meta.description } : {}), ...(meta.author ? { author: meta.author } : {}),
    html: q.customHtml ?? "", js: q.customJs ?? "", ...(q.customCss ? { css: q.customCss } : {}),
    props: Object.entries(q.kit?.props ?? {}).map(([key, v]) => ({ key, label: key, type: typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "text", default: v })),
    answer,
  });
}

/* ------------------------------------------------------------ the answer */

function fieldProblem(f: Pick<KitField, "kind" | "codes" | "min" | "max"> & { integer?: boolean; maxLength?: number }, v: unknown, what: string): string | null {
  if (f.kind === "number") {
    if (!isNum(v)) return `${what} must be a number`;
    if (f.integer && !Number.isInteger(v)) return `${what} must be a whole number`;
    if (isNum(f.min) && v < f.min) return `${what} must be at least ${f.min}`;
    if (isNum(f.max) && v > f.max) return `${what} must be at most ${f.max}`;
    return null;
  }
  if (f.kind === "text") {
    if (typeof v !== "string") return `${what} must be text`;
    if (f.maxLength && v.length > f.maxLength) return `${what} is longer than ${f.maxLength} characters`;
    return null;
  }
  if (typeof v !== "string" && !isNum(v)) return `${what} must be one of its codes`;
  return (f.codes ?? []).some((c) => String(c.code) === String(v)) ? null : `${what} is not one of the codes it declares (${(f.codes ?? []).map((c) => c.code).slice(0, 8).join(", ")})`;
}

/** a stored value against the declaration. Empty (null) is always taken: clearing an answer is a write too */
export function checkKitAnswer(answer: KitAnswer, value: unknown): { ok: true } | { ok: false; reason: string } {
  if (value === null || value === undefined) return { ok: true };
  const no = (reason: string) => ({ ok: false as const, reason });
  if (answer.kind === "number" || answer.kind === "text" || answer.kind === "choice") {
    const m = fieldProblem({ kind: answer.kind, codes: answer.codes, min: isNum(answer.min) ? answer.min : undefined, max: isNum(answer.max) ? answer.max : undefined, integer: answer.integer, maxLength: answer.maxLength }, value, "the answer");
    return m ? no(m) : { ok: true };
  }
  if (answer.kind === "choices") {
    if (!Array.isArray(value)) return no("the answer must be a list of codes");
    if (new Set(value.map(String)).size !== value.length) return no("the answer lists a code twice");
    for (const v of value) { const m = fieldProblem({ kind: "choice", codes: answer.codes }, v, "each code"); if (m) return no(m); }
    return { ok: true };
  }
  if (typeof value !== "object" || Array.isArray(value)) return no("the answer must be a record of its fields");
  const rec = value as Record<string, unknown>;
  for (const k of Object.keys(rec)) if (!(answer.fields ?? []).some((f) => f.key === k)) return no(`the answer has a field "${k}" the kit does not declare`);
  for (const f of answer.fields ?? []) { const v = rec[f.key]; if (v === null || v === undefined || v === "") continue; const m = fieldProblem(f, v, `the field "${f.key}"`); if (m) return no(m); }
  return { ok: true };
}

/* ------------------------------------------------------------ the data */

export interface KitColumn { suffix: string; label: string; dataType: "numeric" | "text"; codes?: { code: string | number; label: string }[]; flagFor?: string }
const coded = (cs: { code: string | number; label: string }[] | undefined) => (cs ?? []).every((c) => Number.isFinite(Number(c.code)));

/** the columns a declared answer becomes: suffix "" is the question's own variable */
export function kitColumns(answer: KitAnswer): KitColumn[] {
  switch (answer.kind) {
    case "number": return [{ suffix: "", label: "", dataType: "numeric" }];
    case "text": return [{ suffix: "", label: "", dataType: "text" }];
    case "choice": return [{ suffix: "", label: "", dataType: coded(answer.codes) ? "numeric" : "text", codes: answer.codes ?? [] }];
    case "choices": return (answer.codes ?? []).map((c) => ({ suffix: `_${String(c.code).replace(/[^\w]/g, "_")}`, label: c.label, dataType: "numeric" as const, flagFor: String(c.code) }));
    case "record": return (answer.fields ?? []).map((f) => ({ suffix: `_${f.key}`, label: f.label, dataType: f.kind === "number" || (f.kind === "choice" && coded(f.codes)) ? "numeric" as const : "text" as const, ...(f.kind === "choice" ? { codes: f.codes ?? [] } : {}) }));
  }
}

/** one stored answer written into its columns */
export function flattenKitAnswer(answer: KitAnswer, value: unknown, varName: string, out: Record<string, unknown>): void {
  if (answer.kind === "choices") {
    const arr = Array.isArray(value) ? value.map(String) : [];
    for (const c of kitColumns(answer)) out[`${varName}${c.suffix}`] = arr.includes(c.flagFor!) ? 1 : 0;
    return;
  }
  if (answer.kind === "record") {
    const rec = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    for (const f of answer.fields ?? []) out[`${varName}_${f.key}`] = rec[f.key] ?? "";
    return;
  }
  out[varName] = value ?? "";
}

/** what a declared answer stores, in a sentence */
export function describeKitAnswer(answer: KitAnswer): string {
  const range = (min: unknown, max: unknown) => (isNum(min) && isNum(max) ? ` from ${min} to ${max}` : isNum(min) ? ` of at least ${min}` : isNum(max) ? ` of at most ${max}` : "");
  switch (answer.kind) {
    case "number": return `A ${answer.integer ? "whole number" : "number"}${range(answer.min, answer.max)}.`;
    case "text": return `Text${answer.maxLength ? ` of at most ${answer.maxLength} characters` : ""}.`;
    case "choice": return `One code: ${(answer.codes ?? []).map((c) => `${c.code} = ${c.label}`).join(", ")}.`;
    case "choices": return `Any of the codes: ${(answer.codes ?? []).map((c) => `${c.code} = ${c.label}`).join(", ")} (one 0/1 column each).`;
    case "record": return `A record with one column per field: ${(answer.fields ?? []).map((f) => `${f.key} (${f.kind === "number" ? `number${range(f.min, f.max)}` : f.kind === "choice" ? "a code" : "text"})`).join(", ")}.`;
  }
}
