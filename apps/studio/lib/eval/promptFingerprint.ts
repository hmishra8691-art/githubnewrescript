import { createHash } from "node:crypto";

/**
 * WHICH PROMPT A RESULT BELONGS TO (platform audit 2026-12-30, roadmap phase 4).
 *
 * A real-model evaluation costs money and is run by hand, so its baseline sits in the repository for weeks while the
 * assistant's instructions go on changing. Nothing said that the recorded pass rate described an older prompt.
 * The fingerprint is a hash of the SOURCES the assistant's instructions are built from — the guides, the guide
 * selector, the prompt builder, and the capability brief the engine writes — taken when an evaluation runs and
 * stored with its baseline. When the sources no longer match a real-model baseline, every later run says so, and
 * `--strict-prompt` fails on it.
 *
 * It is deliberately coarse: a comment edited in a guide changes it. A false "the prompt changed" costs a re-run;
 * a missed one leaves a stale number standing as the truth.
 */
export const PROMPT_SOURCE_PATTERN = /^(?:[A-Za-z]+Guide|guideSelect|prompt)\.ts$/;

export function promptFingerprint(sources: readonly { name: string; content: string }[], brief: string): string {
  const h = createHash("sha256");
  for (const s of [...sources].sort((a, b) => a.name.localeCompare(b.name))) h.update(`\u0000${s.name}\u0000${s.content.replace(/\r\n/g, "\n")}`);
  h.update(`\u0000brief\u0000${brief}`);
  return h.digest("hex").slice(0, 16);
}

/** the real-model baselines recorded against a different prompt than the one in the tree now */
export function staleLiveBaselines(baseline: Record<string, { key: string; recordedAt: string; promptFingerprint?: string }> | null | undefined, current: string): { key: string; recordedAt: string; reason: string }[] {
  return Object.values(baseline ?? {}).filter((b) => b.key.startsWith("live:")).flatMap((b) =>
    !b.promptFingerprint ? [{ key: b.key, recordedAt: b.recordedAt, reason: "was recorded before prompts were fingerprinted" }]
      : b.promptFingerprint !== current ? [{ key: b.key, recordedAt: b.recordedAt, reason: `was recorded against prompt ${b.promptFingerprint}; the tree now has ${current}` }]
      : []);
}
