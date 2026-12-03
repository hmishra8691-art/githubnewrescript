import { z } from "zod";

/**
 * A CUSTOM QUESTION KIT (Level 5 roadmap P9, Phase 3 — 2026-12-03).
 *
 * A Custom Component was a blank box: markup, a script, and an answer that could be anything — so the data file
 * got one text column of whatever the script stored, the component could not be configured without editing its
 * code, and using it twice meant pasting it twice. A kit is a custom question written once, as a file:
 *
 *   html / js / css   the component, exactly as a Custom Component runs it (same sandbox, same code check)
 *   props             what a programmer sets per question without touching the code — "how many stars",
 *                     "the unit". The script reads them as `api.props`
 *   answer            what the component stores, DECLARED: a number in a range, text, one of a list of codes,
 *                     several of them, or a record of named fields. The engine refuses a stored value that does
 *                     not fit, and the data file gets proper columns (numeric, coded, one per field)
 *   samples           example answers; the kit's check proves each one fits what was declared
 *
 * A question that uses a kit carries `kit` (KitUse): which kit and version, the property values, the answer
 * declaration, and a fingerprint of the code as installed — so the survey is self-contained (a respondent's page
 * needs no kit library) and the Studio can say whether the code was edited after it was installed.
 */
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export const KitCode = z.object({ code: z.union([z.string().min(1).max(60), z.number()]), label: z.string().max(200) });
export const KitProp = z.object({
  key: z.string().regex(KEY),
  label: z.string().min(1).max(120),
  type: z.enum(["text", "number", "boolean", "choice"]),
  choices: z.array(z.string().min(1).max(80)).max(40).optional(),
  default: z.union([z.string().max(2000), z.number(), z.boolean()]).optional(),
  required: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  help: z.string().max(300).optional(),
});
export type KitProp = z.infer<typeof KitProp>;
export const KitField = z.object({
  key: z.string().regex(KEY),
  label: z.string().min(1).max(200),
  kind: z.enum(["number", "text", "choice"]),
  codes: z.array(KitCode).max(200).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});
export type KitField = z.infer<typeof KitField>;
export const KitAnswer = z.object({
  kind: z.enum(["number", "text", "choice", "choices", "record"]),
  /** number: the range and whether only whole numbers are taken. A bound may name a number property: "prop:max" */
  min: z.union([z.number(), z.string().regex(/^prop:[A-Za-z][A-Za-z0-9_]*$/)]).optional(),
  max: z.union([z.number(), z.string().regex(/^prop:[A-Za-z][A-Za-z0-9_]*$/)]).optional(),
  integer: z.boolean().optional(),
  /** text: the longest answer taken */
  maxLength: z.number().int().positive().max(20000).optional(),
  /** choice / choices: the codes that can be stored */
  codes: z.array(KitCode).max(200).optional(),
  /** record: the named fields */
  fields: z.array(KitField).max(60).optional(),
});
export type KitAnswer = z.infer<typeof KitAnswer>;

export const COMPONENT_KIT_FORMAT = "rescript.component-kit";
export const ComponentKit = z.object({
  format: z.literal(COMPONENT_KIT_FORMAT),
  formatVersion: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{1,59}$/),
  name: z.string().min(1).max(120),
  version: z.string().regex(/^\d+(\.\d+){0,2}$/),
  description: z.string().max(1000).optional(),
  author: z.string().max(120).optional(),
  html: z.string().max(40000),
  js: z.string().max(60000),
  css: z.string().max(40000).optional(),
  props: z.array(KitProp).max(40).default([]),
  answer: KitAnswer,
  samples: z.array(z.any()).max(20).optional(),
});
export type ComponentKit = z.infer<typeof ComponentKit>;

/** what a question that uses a kit carries */
export const KitUse = z.object({
  id: z.string().max(60),
  name: z.string().max(120),
  version: z.string().max(20),
  props: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  /** the answer declaration with property-bound limits already resolved to numbers */
  answer: KitAnswer,
  /** the code as installed (html + js + css), so an edit made afterwards can be told */
  fingerprint: z.string().max(40).optional(),
});
export type KitUse = z.infer<typeof KitUse>;
