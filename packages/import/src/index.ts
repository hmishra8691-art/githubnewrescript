/**
 * @rescript/import — the Intelligent import engine.
 *
 *   readSource(bytes, fileName)        detection + the right adapter → CanonicalSurvey   (server: zip, zlib, exceljs)
 *   mapCanonical(canonical, options)   CanonicalSurvey → SurveyDefinition, validated      (pure — also "@rescript/import/map")
 *   buildReport(…)                     the migration report and the audit lines
 *   analyzeImport(bytes, fileName, o)  all three
 */
export * from "./canonical.js";
export * from "./detect.js";
export * from "./sources.js";
export * from "./map.js";
export * from "./report.js";
export * from "./quotaSheet.js";
export * from "./fieldState.js";
export * from "./verify.js";
export * from "./mappingDecision.js";
export * from "./graph.js";
export * from "./jsMigrate.js";
export * from "./clarify.js";
export * from "./suggest.js";
export * from "./review.js";
export * from "./reconstruct.js";
export * from "./nativeRegistry.js";
export * from "./equivalence.js";
export * from "./dynamicSim.js";
export { ZIP_LIMITS } from "./zip.js";
export { parseXml } from "./xml.js";
export { extractPdfText } from "./pdf.js";
export { readZip } from "./zip.js";

import { readSource } from "./sources.js";
import { mapCanonical, type MapOptions, type MapResult, type ImportScope } from "./map.js";
import { buildReport, workload, type MigrationReport, type Workload } from "./report.js";
import type { CanonicalSurvey, Issue } from "./canonical.js";
import type { Detection } from "./detect.js";

export interface ImportAnalysis {
  detection: Detection;
  canonical: CanonicalSurvey | null;
  result: MapResult | null;
  report: MigrationReport | null;
  workload: Workload | null;
  issues: Issue[];
}

export async function analyzeImport(bytes: Uint8Array, fileName: string, opts: MapOptions & { scope?: ImportScope }): Promise<ImportAnalysis> {
  const read = await readSource(bytes, fileName);
  if (!read.canonical) return { detection: read.detection, canonical: null, result: null, report: null, workload: null, issues: read.issues };
  const result = mapCanonical(read.canonical, opts);
  return { detection: read.detection, canonical: read.canonical, result, report: buildReport(read.detection, read.canonical, result, opts.scope ?? "full"), workload: workload(read.canonical), issues: read.issues };
}
export * from "./research.js";
export * from "./dataMigration.js";
export * from "./sideBySide.js";
export * from "./trackerContinuity.js";
export * from "./portfolio.js";
export * from "./exportAdapters.js";
export * from "./learning.js";
export * from "./platformKnowledge.js";
/* Intelligent Mode upgrade (2026-11-13): the orchestrated import and its engines */
export * from "./intelligence/methodology.js";
export * from "./intelligence/understand.js";
export * from "./intelligence/content.js";
export * from "./intelligence/pipeline.js";
