import "server-only";
import { can } from "@rescript/access";
import { docsFromHighlights, docsFromReport, docsFromStory, redactText, type AnalysisResult, type RepoDoc } from "@rescript/analytics";
import type { ProjectContext } from "@/lib/guard";
import { BoundedLru } from "@/lib/boundedLru";

/**
 * WHAT ONE PROJECT GIVES THE RESEARCH REPOSITORY (R10), FOR ONE READER.
 *
 *   published reports   the current published version of each (its insights and written text)     analytics.read
 *   story reports       the saved story document                                                  analytics.read
 *   highlight reels     the quotes a researcher curated                                           responses.read
 *
 * Quotes are redacted with the project's own settings (names list, e-mails, numbers) unless this reader has
 * contact-detail access, exactly as the highlights screen shows them. Nothing else of a project is read: no
 * responses, no transcripts, no unpublished report.
 *
 * There is no stored index. Each project's documents are read when searched and kept in memory for a few minutes
 * per reader and project. The ceilings below keep one search bounded; a project past them is searched in part, and
 * the route says so.
 */
export const REPO_LIMITS = { projects: 30, reports: 8, stories: 6, reels: 20 } as const;
const TTL_MS = 5 * 60_000;
const cache = new BoundedLru<string, { at: number; docs: RepoDoc[]; partial: boolean }>(300);

export async function projectDocs(gate: ProjectContext, project: { id: string; title: string }): Promise<{ docs: RepoDoc[]; partial: boolean }> {
  const pii = can(gate.grant, "responses.read_pii"), quotes = can(gate.grant, "responses.read");
  const key = `${gate.user.userId}:${project.id}:${pii ? 1 : 0}${quotes ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return { docs: hit.docs, partial: hit.partial };
  const db = gate.db;
  const docs: RepoDoc[] = [];
  let partial = false;

  const { data: reps } = await db.from("analytics_reports").select("id, name, published_version").eq("survey_id", project.id).is("deleted_at", null).not("published_version", "is", null).order("updated_at", { ascending: false }).limit(REPO_LIMITS.reports + 1);
  const reports = (reps ?? []) as { id: string; name: string; published_version: number }[];
  if (reports.length > REPO_LIMITS.reports) partial = true;
  for (const r of reports.slice(0, REPO_LIMITS.reports)) {
    const { data: v } = await db.from("analytics_report_versions").select("definition, snapshot, published_at").eq("report_id", r.id).eq("version", r.published_version).maybeSingle();
    const ver = v as { definition: Record<string, unknown> | null; snapshot: Record<string, AnalysisResult> | null; published_at: string | null } | null;
    /* a published story is read from the stories below, once */
    if (!ver?.definition || (ver.definition as { storyDoc?: unknown }).storyDoc) continue;
    docs.push(...docsFromReport({ project, report: { id: r.id, name: r.name, version: r.published_version, publishedAt: ver.published_at }, definition: ver.definition as never, snapshot: ver.snapshot }));
  }

  const { data: sts } = await db.from("analytics_story_reports").select("id, title, version, definition, updated_at").eq("survey_id", project.id).is("deleted_at", null).order("updated_at", { ascending: false }).limit(REPO_LIMITS.stories + 1);
  const stories = (sts ?? []) as { id: string; title: string; version: number; definition: { scenes?: unknown[] } | null; updated_at: string }[];
  if (stories.length > REPO_LIMITS.stories) partial = true;
  for (const s of stories.slice(0, REPO_LIMITS.stories)) if (Array.isArray(s.definition?.scenes)) docs.push(...docsFromStory({ project, story: { id: s.id, title: s.title, version: s.version, updatedAt: s.updated_at }, doc: s.definition as never }));

  if (quotes) {
    const { data: hl, error } = await db.from("qual_highlights").select("id, name, items, updated_at").eq("survey_id", project.id).order("updated_at", { ascending: false }).limit(REPO_LIMITS.reels + 1);
    if (!error) {
      const reels = (hl ?? []) as { id: string; name: string; items: unknown; updated_at: string }[];
      if (reels.length > REPO_LIMITS.reels) partial = true;
      let names: string[] = [];
      if (!pii) {
        const { data: cfg } = await db.from("qual_codings").select("settings").eq("survey_id", project.id).maybeSingle();
        const list = (cfg as { settings?: { redactNames?: unknown } } | null)?.settings?.redactNames;
        names = Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
      }
      docs.push(...docsFromHighlights({ project, redact: (t) => (pii ? t : redactText(t, { names }).text), reels: reels.slice(0, REPO_LIMITS.reels).map((r) => ({ id: r.id, name: r.name, updatedAt: r.updated_at, items: Array.isArray(r.items) ? (r.items as never[]) : [] })) }));
    }
  }
  cache.set(key, { at: Date.now(), docs, partial });
  return { docs, partial };
}
