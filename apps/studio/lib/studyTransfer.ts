/**
 * FROM A SAMPLE TO THE STUDY (2026-12-31).
 *
 * Design Generators shows every method with a worked sample. Until now the sample could only be looked at: a study
 * method's button opened Study design EMPTY (the sample's product, prices and attributes had to be typed again), and
 * a choice design's sample could become a design file but not the questions around it.
 *
 * Three small pure functions, so the screen and its tests share one reading:
 *   · fieldsFromInputs      a method's inputs written the way Study design's boxes hold them (the inverse of
 *                           inputsFromFields — what the boxes say is exactly what the sample was built from)
 *   · studyStartFromDesign  a choice design's sample (its attributes or items) as the inputs of the study method that
 *                           uses that design, when there is one
 *   · planSampleAddition    the sample study built on a copy of the survey through the same gate as every edit:
 *                           what would be added, or why it cannot be
 *
 * Nothing here builds a study itself — the methodology builders and applySurveyActions do.
 */
import { STUDY_METHODOLOGIES, applySurveyActions, coerceSurveyActions, parseAttributes, parseList, parsePrices, type Methodology, type MethodInputs } from "@rescript/engine";
import type { SurveyDefinition } from "@rescript/schema";

export type StudyFields = Record<string, string>;

/** what Study design's boxes say → the method's inputs (moved here from StudyDesignPanel, unchanged) */
export function inputsFromFields(m: Methodology, f: StudyFields): MethodInputs {
  const out: MethodInputs = {};
  for (const i of m.inputs) {
    const v = (f[i.key] ?? "").trim();
    if (!v) continue;
    if (i.kind === "attributes") out.attributes = parseAttributes(v);
    else if (i.kind === "prices") out.prices = parsePrices(v);
    else if (i.kind === "list") (out as Record<string, unknown>)[i.key] = parseList(v);
    else if (i.kind === "number") (out as Record<string, unknown>)[i.key] = Number(v);
    else (out as Record<string, unknown>)[i.key] = v;
  }
  return out;
}

/** a method's inputs → the text of Study design's boxes; only the inputs the method has, only the ones given */
export function fieldsFromInputs(m: Methodology, inputs: MethodInputs): StudyFields {
  const out: StudyFields = {};
  for (const i of m.inputs) {
    const v = i.kind === "attributes" ? inputs.attributes : (inputs as Record<string, unknown>)[i.key];
    if (v == null) continue;
    if (i.kind === "attributes") { if (Array.isArray(v) && v.length) out[i.key] = (v as { name: string; levels: string[] }[]).map((a) => `${a.name}: ${a.levels.join(", ")}`).join("\n"); }
    else if (i.kind === "prices") { if (Array.isArray(v) && v.length) out[i.key] = (v as number[]).join(", "); }
    else if (i.kind === "list") { if (Array.isArray(v) && v.length) out[i.key] = (v as string[]).join("\n"); }
    else if (String(v).trim()) out[i.key] = String(v);
  }
  return out;
}

/** the study method that is built around each choice design — the experiment and the free-form file have none */
export const STUDY_FOR_DESIGN: Record<string, string> = { conjoint: "conjoint_pricing", maxdiff: "maxdiff", acbc: "acbc", menu: "menu_conjoint", cva: "rating_conjoint" };

type NamedLevels = { name: string; levels: string[] };
const namedLevels = (v: unknown): NamedLevels[] => (Array.isArray(v) ? v.filter((a): a is NamedLevels => !!a && typeof a === "object" && typeof (a as NamedLevels).name === "string" && Array.isArray((a as NamedLevels).levels)).map((a) => ({ name: a.name, levels: a.levels.map(String) })) : []);

/**
 * A choice design's configuration as the start of its study. A level may hold a comma ("$1,099"), and the boxes
 * separate levels with commas — so a comma inside a level is dropped ("$1099") rather than splitting it in two.
 */
export function studyStartFromDesign(kind: string, config: Record<string, unknown>): { method: Methodology; fields: StudyFields } | null {
  const method = STUDY_METHODOLOGIES.find((m) => m.id === STUDY_FOR_DESIGN[kind]);
  if (!method) return null;
  const clean = (a: NamedLevels[]) => a.map((x) => ({ name: x.name.replace(/[:\n]/g, " ").trim(), levels: x.levels.map((l) => l.replace(/[,;|\n]/g, "").trim()).filter(Boolean) })).filter((x) => x.name && x.levels.length);
  const attributes = clean(namedLevels(config.attributes).length ? namedLevels(config.attributes) : namedLevels(config.items));
  const items = Array.isArray(config.items) && config.items.every((x) => typeof x === "string") ? (config.items as string[]).map((x) => x.replace(/[;\n]/g, " ").trim()).filter(Boolean) : [];
  const fields = fieldsFromInputs(method, { ...(attributes.length ? { attributes } : {}), ...(items.length ? { items } : {}) });
  return Object.keys(fields).length ? { method, fields } : null;
}

export interface SampleAddition {
  ok: boolean;
  /** the survey with the sample study in it — null when it could not be built */
  next: SurveyDefinition | null;
  questions: number;
  designs: number;
  /** the codes of the questions that would be added, in order */
  codes: string[];
  errors: string[];
  warnings: string[];
}

/** the method built from these inputs on a copy of the survey — nothing is changed */
export function planSampleAddition(def: SurveyDefinition, m: Methodology, inputs: MethodInputs): SampleAddition {
  const none = (errors: string[], warnings: string[] = []): SampleAddition => ({ ok: false, next: null, questions: 0, designs: 0, codes: [], errors, warnings });
  try {
    const c = coerceSurveyActions(m.build(inputs));
    const r = c.actions.length ? applySurveyActions(def, c.actions) : null;
    const errors = [...c.rejected.map((x) => String((x as { reason?: string }).reason ?? x)), ...(r?.errors ?? [])];
    if (!r) return none(errors.length ? errors : ["The method built nothing from these inputs."]);
    if (errors.length) return none(errors, r.warnings);
    const before = new Set(def.questions.map((q) => q.id));
    const fresh = r.def.questions.filter((q) => !before.has(q.id));
    return { ok: true, next: r.def, questions: fresh.length, designs: (r.def.designs ?? []).length - (def.designs ?? []).length, codes: fresh.map((q) => q.code), errors: [], warnings: r.warnings };
  } catch (e) { return none([(e as Error).message]); }
}
