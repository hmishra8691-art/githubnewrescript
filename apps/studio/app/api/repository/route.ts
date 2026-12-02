import { NextRequest, NextResponse } from "next/server";
import { buildRepoIndex, searchRepo, type RepoDoc, type RepoKind } from "@rescript/analytics";
import { platformDb } from "@/lib/db";
import { isFailure, requireProjectFor, requireUser } from "@/lib/guard";
import { REPO_LIMITS, projectDocs } from "@/lib/repositoryLoad";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * THE RESEARCH REPOSITORY (R10). GET /api/repository?q=…&kind=finding,quote&project=<id> → findings, report text,
 * story scenes and curated quotes across the projects the person signed in can open, each with its citation.
 *
 * ACCESS IS DECIDED PER PROJECT, BY THE PROJECT'S OWN GATE: every project is passed through `requireProjectFor`
 * with `analytics.read` before a row of it is read, and quotes also need `responses.read` (lib/repositoryLoad).
 * A project the person cannot open contributes nothing and is not named.
 *
 * Searching is by words (see `searchRepo`); there is no vector index. The most recently updated
 * `REPO_LIMITS.projects` projects are searched; the answer says when there were more.
 */
const KINDS: RepoKind[] = ["finding", "report_text", "story", "quote"];
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim();
  if (q.length > 300) return json({ error: "Search for something shorter." }, 400);
  const kinds = (sp.get("kind") ?? "").split(",").filter((k): k is RepoKind => KINDS.includes(k as RepoKind));
  const only = (sp.get("project") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x));

  const { data: mine, error } = await platformDb().rpc("rescript_my_projects", { p_user: user.userId, p_lock_stale_seconds: user.policies.lock.staleAfterSeconds });
  if (error) return json({ error: "Your projects could not be listed." }, 500);
  const all = ((mine ?? []) as { survey_id: string; title: string; updated_at: string }[]).sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
  const projects = all.slice(0, REPO_LIMITS.projects);
  if (!q) return json(searchRepo(buildRepoIndex([]), ""));

  const docs: RepoDoc[] = [];
  let opened = 0, partial = false;
  /* a few at a time: each project is its own gate and its own reads */
  for (let i = 0; i < projects.length; i += 5) {
    const got = await Promise.all(projects.slice(i, i + 5).map(async (p) => {
      const gate = await requireProjectFor(user, p.survey_id, "analytics.read");
      if (isFailure(gate)) return null;
      try { return await projectDocs(gate, { id: p.survey_id, title: p.title || "Untitled project" }); } catch (e) { console.error(`[rescript:repository] project ${p.survey_id} could not be read:`, e); return { docs: [], partial: true }; }
    }));
    for (const g of got) if (g) { opened++; docs.push(...g.docs); partial ||= g.partial; }
  }
  const result = searchRepo(buildRepoIndex(docs), q, { kinds, projectIds: only, limit: 40 });
  const limits: string[] = [];
  if (all.length > projects.length) limits.push(`Only your ${projects.length} most recently updated projects were searched, of ${all.length}.`);
  if (partial) limits.push(`Some projects hold more than was read (at most ${REPO_LIMITS.reports} published reports, ${REPO_LIMITS.stories} stories and ${REPO_LIMITS.reels} highlight reels per project).`);
  return json({
    ...result,
    /* a hit names its project and source; ids go out only as the link to open the project */
    hits: result.hits.map((h) => ({ kind: h.doc.kind, title: h.doc.title, snippet: h.snippet, citation: h.citation, project: h.doc.project, source: { type: h.doc.source.type, name: h.doc.source.name, version: h.doc.source.version ?? null, location: h.doc.source.location ?? null }, base: h.doc.base ?? null, evidence: h.doc.evidence ?? null, date: h.doc.date ?? null, href: `/studio/${h.doc.project.id}`, score: h.score })),
    searched: { ...result.searched, projects: opened },
    limits,
  });
}
