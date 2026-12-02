import type { AnalysisResult } from "./types.js";
import type { StoryReport } from "./story/types.js";
import { askTokens } from "./askSnapshot.js";

/**
 * THE RESEARCH REPOSITORY (Level 5 roadmap R10, Phase 3 — 2026-12-02): search across every project's findings,
 * quotes and reports, with citations.
 *
 * WHAT IS SEARCHED. Three things a team has already signed off or curated, never raw data:
 *
 *   findings   the insight sentences of each analysis in a report's PUBLISHED version, and the written text of the
 *              report (summaries, text blocks)
 *   stories    the main scenes of a story report: its findings, conclusions and recommendations
 *   quotes     the excerpts a researcher put in a highlight reel
 *
 * Every hit carries its citation: the project, the report or reel and its version, where in it (the chart, the
 * scene, the speaker and time), and the base where there is one.
 *
 * HOW IT RANKS. By words (BM25 over stemmed tokens, a title counting double, a quoted phrase required as written).
 * THERE IS NO VECTOR INDEX: a search for "price" does not find "cost" unless the text says "price". That is the
 * roadmap's stated dependency and it is not built; the result says how it searched so nobody takes it for more.
 *
 * Pure. The route decides which projects a person may search and hands in only their documents.
 */
export type RepoKind = "finding" | "report_text" | "story" | "quote";
export interface RepoDoc {
  id: string; kind: RepoKind; text: string; title: string;
  project: { id: string; title: string };
  source: { type: "report" | "story" | "highlight_reel"; id: string; name: string; version?: number | null; location?: string | null };
  base?: number | null; date?: string | null; evidence?: string | null;
}
export interface RepoHit { doc: RepoDoc; score: number; snippet: string; matched: string[]; citation: string }
export interface RepoResult {
  query: string; hits: RepoHit[]; total: number;
  facets: { kinds: Record<string, number>; projects: { id: string; title: string; count: number }[] };
  searched: { documents: number; projects: number; method: string };
  note: string | null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
/** markdown down to its words: enough for a text block, not a renderer */
const plainText = (md: string) => clean(md.replace(/```[\s\S]*?```/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_#>`~|]/g, " "));

export function citeRepo(d: RepoDoc): string {
  const src = d.source.type === "report" ? `report “${d.source.name}”${d.source.version ? ` v${d.source.version}` : ""}` : d.source.type === "story" ? `story “${d.source.name}”${d.source.version ? ` v${d.source.version}` : ""}` : `highlight reel “${d.source.name}”`;
  return [d.project.title, src, d.source.location || null, typeof d.base === "number" ? `n = ${d.base}` : null].filter(Boolean).join(" · ");
}

/* ------------------------------------------------------------ what a source gives */

interface BlockLike { id?: string; type?: string; title?: string; analysisId?: string; analysisIds?: string[]; markdown?: string; text?: string }
export function docsFromReport(a: { project: RepoDoc["project"]; report: { id: string; name: string; version: number | null; publishedAt?: string | null }; definition: { title?: string; blocks?: BlockLike[]; widgets?: BlockLike[] | null }; snapshot: Record<string, AnalysisResult> | null }): RepoDoc[] {
  const out: RepoDoc[] = [];
  const source = (location?: string | null): RepoDoc["source"] => ({ type: "report", id: a.report.id, name: a.report.name, version: a.report.version, location: location ?? null });
  const blocks = [...(a.definition.blocks ?? []), ...(a.definition.widgets ?? [])];
  const titleOf = new Map<string, string>();
  for (const b of blocks) if (b.analysisId && b.title && !titleOf.has(b.analysisId)) titleOf.set(b.analysisId, b.title);
  for (const [id, r] of Object.entries(a.snapshot ?? {})) {
    if (!r || r.error) continue;
    const title = titleOf.get(id) ?? r.name ?? "Analysis";
    (r.insights ?? []).forEach((ins, i) => { const text = clean(ins); if (text) out.push({ id: `${a.report.id}:${a.report.version}:${id}:${i}`, kind: "finding", text, title, project: a.project, source: source(title), base: r.base?.n ?? null, date: a.report.publishedAt ?? null }); });
  }
  blocks.forEach((b, i) => {
    const raw = b.type === "text" ? b.markdown : b.type === "executive_summary" ? b.text : undefined;
    const text = raw ? plainText(raw) : "";
    if (text) out.push({ id: `${a.report.id}:${a.report.version}:b${b.id ?? i}`, kind: "report_text", text, title: b.title || (b.type === "executive_summary" ? "Executive summary" : a.definition.title || a.report.name), project: a.project, source: source(b.title || (b.type === "executive_summary" ? "Executive summary" : null)), date: a.report.publishedAt ?? null });
  });
  return out;
}

const STORY_KINDS = new Set(["summary", "finding", "comparison", "hypotheses", "statistic", "kpis", "wave", "themes", "conclusions", "recommendations", "limitations"]);
export function docsFromStory(a: { project: RepoDoc["project"]; story: { id: string; title: string; version: number | null; updatedAt?: string | null }; doc: Pick<StoryReport, "scenes"> & { createdFrom?: { n?: number } } }): RepoDoc[] {
  const out: RepoDoc[] = [];
  for (const s of a.doc.scenes ?? []) {
    if (s.section !== "main" || !STORY_KINDS.has(s.kind)) continue;
    const v = s.visual;
    const extra = v?.type === "bullets" ? v.items : v?.type === "verdicts" ? v.items.map((x) => `${x.label}: ${x.text} (${x.verdict.replace(/_/g, " ")}; ${x.reason})`) : v?.type === "stat" ? [`${v.value} ${v.label}. ${v.detail}`] : [];
    const text = clean([s.body, ...extra].filter(Boolean).join(" "));
    if (!text && !clean(s.title)) continue;
    const base = v?.type === "chart" ? v.data.base : v?.type === "table" ? v.table.base : null;
    out.push({ id: `${a.story.id}:${a.story.version}:${s.id}`, kind: "story", text: text || clean(s.title), title: clean(s.title), project: a.project, source: { type: "story", id: a.story.id, name: a.story.title, version: a.story.version, location: s.kicker ? `${clean(s.kicker)}: ${clean(s.title)}` : clean(s.title) }, base: base ?? null, date: a.story.updatedAt ?? null, evidence: s.evidence ?? null });
  }
  return out;
}

interface ReelLike { id: string; name: string; updatedAt?: string | null; items: { excerptId?: string; note?: string; snapshot?: { quote?: string; speaker?: string; group?: string; start?: number } }[] }
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** `redact` is the project's own redaction for this reader (names, e-mails, numbers); the quote is never indexed unredacted for a reader without contact-detail access */
export function docsFromHighlights(a: { project: RepoDoc["project"]; reels: ReelLike[]; redact: (text: string) => string }): RepoDoc[] {
  const out: RepoDoc[] = [];
  for (const reel of a.reels) reel.items.forEach((it, i) => {
    const quote = clean(a.redact(String(it.snapshot?.quote ?? "")));
    if (!quote) return;
    const where = [it.snapshot?.speaker ? clean(a.redact(it.snapshot.speaker)) : null, it.snapshot?.group ? clean(it.snapshot.group) : null, typeof it.snapshot?.start === "number" ? `at ${mmss(it.snapshot.start)}` : null].filter(Boolean).join(", ");
    out.push({ id: `${reel.id}:${it.excerptId ?? i}`, kind: "quote", text: quote, title: reel.name, project: a.project, source: { type: "highlight_reel", id: reel.id, name: reel.name, location: where || null }, date: reel.updatedAt ?? null });
  });
  return out;
}

/* ------------------------------------------------------------ the index and the search */

export interface RepoIndex { docs: RepoDoc[]; body: string[][]; title: Set<string>[]; df: Map<string, number>; avg: number }
export function buildRepoIndex(docs: RepoDoc[]): RepoIndex {
  /* the same sentence published in two versions of a report is one document: the newest is kept */
  const seen = new Map<string, RepoDoc>();
  for (const d of docs) { const k = `${d.project.id}|${d.kind}|${d.text.toLowerCase()}`; const prev = seen.get(k); if (!prev || (d.source.version ?? 0) >= (prev.source.version ?? 0)) seen.set(k, d); }
  const kept = [...seen.values()];
  const body = kept.map((d) => askTokens(d.text)), title = kept.map((d) => new Set(askTokens(`${d.title} ${d.source.name}`)));
  const df = new Map<string, number>();
  body.forEach((b, i) => { for (const t of new Set([...b, ...title[i]])) df.set(t, (df.get(t) ?? 0) + 1); });
  return { docs: kept, body, title, df, avg: body.reduce((s, b) => s + b.length, 0) / Math.max(1, body.length) };
}

function snippetOf(text: string, words: string[], phrase: string | null): string {
  const lower = text.toLowerCase();
  let at = phrase ? lower.indexOf(phrase) : -1;
  if (at < 0) for (const m of lower.matchAll(/[a-z0-9]+/g)) { if (words.includes(askTokens(m[0])[0] ?? "")) { at = m.index ?? 0; break; } }
  if (at < 0 || text.length <= 240) return clip(text, 240);
  const start = Math.max(0, at - 90), end = Math.min(text.length, at + 150);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export interface RepoQuery { kinds?: RepoKind[]; projectIds?: string[]; limit?: number }
export function searchRepo(index: RepoIndex, query: string, opts: RepoQuery = {}): RepoResult {
  const q = clean(query).slice(0, 300);
  const phrases = [...q.matchAll(/"([^"]{2,80})"/g)].map((m) => m[1].toLowerCase());
  const words = [...new Set(askTokens(q.replace(/"/g, " ")))];
  const N = index.docs.length;
  const projects = new Set(index.docs.map((d) => d.project.id)).size;
  const searched = { documents: N, projects, method: "words (no meaning-based search: a different word for the same thing is not found)" };
  const none = (note: string): RepoResult => ({ query: q, hits: [], total: 0, facets: { kinds: {}, projects: [] }, searched, note });
  if (!words.length && !phrases.length) return none("Type what you are looking for, for example “price sensitivity” or \"too expensive\" in quotes for the exact words.");
  if (!N) return none("There is nothing to search yet: no published report, story or highlight reel in the projects you can open.");
  const k1 = 1.2, b = 0.75;
  const scored: RepoHit[] = [];
  index.docs.forEach((d, i) => {
    /* a phrase may be in the title (a story scene's headline) as well as in the text */
    const lower = `${d.title} \n ${d.text}`.toLowerCase();
    if (phrases.some((p) => !lower.includes(p))) return;
    const tf = new Map<string, number>();
    for (const t of index.body[i]) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    const matched: string[] = [];
    for (const w of words) {
      const f = (tf.get(w) ?? 0) + (index.title[i].has(w) ? 2 : 0);
      if (!f) continue;
      matched.push(w);
      const idf = Math.log(1 + (N - (index.df.get(w) ?? 0) + 0.5) / ((index.df.get(w) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * index.body[i].length) / (index.avg || 1))));
    }
    if (!matched.length && !phrases.length) return;
    /* every word found is worth more than one word found often */
    if (words.length) score *= 0.5 + 0.5 * (matched.length / words.length);
    if (phrases.length) score += 2 * phrases.length;
    scored.push({ doc: d, score: Math.round(score * 1000) / 1000, snippet: snippetOf(d.text.toLowerCase().includes(phrases[0] ?? "") ? d.text : `${d.title}. ${d.text}`, words, phrases[0] ?? null), matched, citation: citeRepo(d) });
  });
  const kinds: Record<string, number> = {};
  const byProject = new Map<string, { id: string; title: string; count: number }>();
  for (const h of scored) { kinds[h.doc.kind] = (kinds[h.doc.kind] ?? 0) + 1; const p = byProject.get(h.doc.project.id) ?? { id: h.doc.project.id, title: h.doc.project.title, count: 0 }; p.count++; byProject.set(p.id, p); }
  const filtered = scored.filter((h) => (!opts.kinds?.length || opts.kinds.includes(h.doc.kind)) && (!opts.projectIds?.length || opts.projectIds.includes(h.doc.project.id)));
  filtered.sort((x, y) => y.score - x.score || (y.doc.date ?? "").localeCompare(x.doc.date ?? "") || x.doc.id.localeCompare(y.doc.id));
  const limit = Math.min(100, Math.max(1, opts.limit ?? 25));
  return {
    query: q, hits: filtered.slice(0, limit), total: filtered.length,
    facets: { kinds, projects: [...byProject.values()].sort((x, y) => y.count - x.count || x.title.localeCompare(y.title)) },
    searched,
    note: filtered.length ? null : scored.length ? "Nothing matches with those filters. Clear a filter to see the other matches." : `Nothing in ${N} document${N === 1 ? "" : "s"} uses ${phrases.length ? "those exact words" : "those words"}. The search matches words, not meaning: try the word the report would have used.`,
  };
}
