import { NextRequest, NextResponse } from "next/server";
import { SurveyDefinition } from "@rescript/schema";
import { assembleBrief, type BriefSource, type MethodInputs } from "@rescript/engine";
import { methodProject, PROJECT_TYPES, type ProjectType } from "@rescript/templates";
import { isFailure, requireProject, requireProjectFor } from "@/lib/guard";
import { loadDefinition } from "@/lib/analytics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * A BRIEF FROM SEVERAL INPUTS (Level 5 roadmap A14), and the method project it points to (A12).
 *
 *   POST { sources: [...], definition?, plan?: true }
 *
 *   sources   up to 20, each { id, name, kind } and:
 *               document       text (already read from the file; at most 200,000 characters)
 *               questionnaire  definition, or surveyId of a project the caller can read (its saved survey is loaded)
 *               stimulus       label, mediaType?, url?, description?
 *               dataset        n, variables: [{ name, label?, categories?: [{ code, label, count }] }]
 *   plan      also plan the method project the sources point to, on `definition` (the survey open in the editor) or
 *             this project's saved survey, with the stimuli as its concepts
 *
 * Read-only: nothing is stored or changed (project.read). Every line of the answer carries its citations; conflicts
 * and gaps are returned as such, never resolved here.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const UUID = /^[0-9a-f-]{36}$/i;

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;
  const body = (await req.json().catch(() => null)) as { sources?: unknown; definition?: unknown; plan?: unknown } | null;
  if (!Array.isArray(body?.sources) || !body!.sources.length) return json({ error: "sources must be a list of at least one input" }, 400);
  if (body!.sources.length > 20) return json({ error: "At most 20 sources at a time." }, 400);
  const sources: BriefSource[] = [];
  const problems: string[] = [];
  for (const [i, raw] of (body!.sources as Record<string, unknown>[]).entries()) {
    const id = str(raw?.id, 64) || `s${i + 1}`;
    const name = str(raw?.name, 200) || `Source ${i + 1}`;
    const kind = raw?.kind;
    if (kind === "document") {
      const text = str(raw.text, 200_000);
      if (!text.trim()) { problems.push(`${name}: a document needs its text.`); continue; }
      sources.push({ id, name, kind, text });
    } else if (kind === "questionnaire") {
      let def: SurveyDefinition | null = null;
      if (raw.definition) { const p = SurveyDefinition.safeParse(raw.definition); if (p.success) def = p.data; else { problems.push(`${name}: that is not a survey definition.`); continue; } }
      else if (typeof raw.surveyId === "string" && UUID.test(raw.surveyId)) {
        /* another project: only one the caller can read, answered as unknown otherwise */
        const other = raw.surveyId === params.id ? gate : await requireProjectFor(gate.user, raw.surveyId, "project.read");
        if (isFailure(other)) { problems.push(`${name}: that project is not one you can read.`); continue; }
        const loaded = await loadDefinition(other.db as never, raw.surveyId);
        if ("error" in loaded) { problems.push(`${name}: ${loaded.error}`); continue; }
        def = loaded.def as SurveyDefinition;
      }
      if (!def) { problems.push(`${name}: a questionnaire needs a definition or a surveyId.`); continue; }
      sources.push({ id, name, kind, def });
    } else if (kind === "stimulus") {
      const label = str(raw.label, 120).trim();
      if (!label) { problems.push(`${name}: a stimulus needs a label.`); continue; }
      const mediaType = ["image", "video", "audio", "text"].includes(String(raw.mediaType)) ? (raw.mediaType as "image" | "video" | "audio" | "text") : undefined;
      sources.push({ id, name, kind, label, ...(mediaType ? { mediaType } : {}), ...(str(raw.url, 500) ? { url: str(raw.url, 500) } : {}), ...(str(raw.description, 1000) ? { description: str(raw.description, 1000) } : {}) });
    } else if (kind === "dataset") {
      const n = Number(raw.n);
      const vars = Array.isArray(raw.variables) ? (raw.variables as Record<string, unknown>[]).slice(0, 2000) : [];
      if (!Number.isFinite(n) || n < 0) { problems.push(`${name}: a dataset needs its number of cases (n).`); continue; }
      sources.push({ id, name, kind, n, variables: vars.filter((v) => str(v?.name, 100)).map((v) => ({ name: str(v.name, 100), ...(str(v.label, 300) ? { label: str(v.label, 300) } : {}), ...(Array.isArray(v.categories) ? { categories: (v.categories as Record<string, unknown>[]).slice(0, 200).map((c) => ({ code: str(c?.code, 60) || String(c?.code ?? ""), label: str(c?.label, 200), count: Math.max(0, Number(c?.count) || 0) })) } : {}) })) });
    } else problems.push(`${name}: kind must be document, questionnaire, stimulus or dataset.`);
  }
  if (!sources.length) return json({ error: "No source could be read.", problems }, 400);
  const brief = assembleBrief(sources);

  let project: unknown = null;
  let projectWhy: string | null = null;
  if (body!.plan === true) {
    if (!brief.projectType) projectWhy = "The sources do not point to one method, so no project was planned. Name the method, or plan one by its name.";
    else if (!PROJECT_TYPES.some((p) => p.id === brief.projectType!.type)) projectWhy = `The method the sources name (${brief.projectType.type}) has no project type.`;
    else {
      let def: SurveyDefinition | null = null;
      if (body!.definition) { const p = SurveyDefinition.safeParse(body!.definition); if (p.success) def = p.data; }
      if (!def) { const loaded = await loadDefinition(gate.db as never, params.id); if (!("error" in loaded)) def = loaded.def as SurveyDefinition; }
      if (!def) projectWhy = "This project's survey could not be loaded to plan on.";
      else {
        const fact = <T,>(k: string) => brief.facts.find((f) => f.key === k)?.value as T | undefined;
        const inputs: MethodInputs = { ...(brief.concepts.length ? { concepts: brief.concepts.map((c) => c.label) } : {}), ...(fact<number>("sampleSize") ? { sample: fact<number>("sampleSize")! } : {}), ...(fact<number>("loiMinutes") ? { minutes: fact<number>("loiMinutes")! } : {}) };
        project = methodProject(def, brief.projectType.type as ProjectType, { inputs, ...(fact<string>("objective") ? { objective: fact<string>("objective")! } : {}) });
      }
    }
  }
  return json({ brief, problems, project, projectWhy });
}
