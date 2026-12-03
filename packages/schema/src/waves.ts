import { z } from "zod";

/**
 * THE WAVES OF A TRACKING STUDY (Level 5 roadmap P6, Phase 3 — 2026-12-03).
 *
 * A tracker is one questionnaire fielded again and again. This is the questionnaire's own record of that:
 *
 *   waves      each wave that was started: an id (it is also the value of the embedded field WAVE while that wave
 *              is in field, so every response says which wave it belongs to), a label, a period, when it started
 *              and the survey version it started from
 *   current    the wave in field now
 *   tracked    the questions whose trend matters: the ones that must be asked the same way every wave
 *   baseline   how each tracked question's variables were asked in the wave before the current one (name, wording,
 *              answers and codes), taken when the current wave was started. It is what "has this changed since
 *              last wave" is measured against, and it travels with the questionnaire, so the check needs nothing
 *              else
 *
 * A question asked only in some waves carries that as ordinary display logic on WAVE, so the runtime needs no new
 * rule and an export shows exactly why it was or was not asked.
 */
export const WAVE_FIELD = "WAVE";
export const WaveId = z.string().min(1).max(20).regex(/^[A-Za-z0-9_-]+$/);
export const Wave = z.object({
  id: WaveId,
  label: z.string().min(1).max(80),
  period: z.string().max(40).optional(),
  startedAt: z.string().optional(),
  /** the survey version in the editor when the wave was started */
  fromVersion: z.string().max(20).optional(),
});
export const WaveVariableSnapshot = z.object({
  name: z.string().max(200),
  /** the question it belongs to */
  questionId: z.string().max(200),
  label: z.string().max(2000),
  text: z.string().max(4000).optional(),
  responseType: z.string().max(60).optional(),
  values: z.array(z.tuple([z.string().max(60), z.string().max(600)])).max(500).default([]),
});
export const WavePlan = z.object({
  current: WaveId,
  waves: z.array(Wave).min(1).max(200),
  tracked: z.array(z.string()).max(3000).default([]),
  /** the wave the baseline describes (the one before `current`); absent in the first wave */
  baselineWave: WaveId.optional(),
  baseline: z.array(WaveVariableSnapshot).max(30000).default([]),
});
export type Wave = z.infer<typeof Wave>;
export type WavePlan = z.infer<typeof WavePlan>;
export type WaveVariableSnapshot = z.infer<typeof WaveVariableSnapshot>;
