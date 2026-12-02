import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRepoIndex, citeRepo, docsFromHighlights, docsFromReport, docsFromStory, searchRepo, type RepoDoc } from "./repository.js";
import { runAnalysis } from "./analyses/index.js";
import { kds } from "./analyses/knownFixture.js";
import type { AnalysisResult } from "./types.js";

const P1 = { id: "p1", title: "Brand tracker 2026" }, P2 = { id: "p2", title: "Pricing study" };
const sat = runAnalysis({ name: "Satisfaction by gender", kind: "crosstab", dataset: { environment: "LIVE", dataset: "all" }, variables: ["SAT", "GENDER"], rows: ["SAT"], columns: ["GENDER"], measure: "pct_col" } as never, kds()) as AnalysisResult;
const reportDocs = docsFromReport({
  project: P1, report: { id: "r1", name: "Q3 readout", version: 3, publishedAt: "2026-11-30T10:00:00Z" },
  definition: { title: "Q3 readout", blocks: [{ id: "b1", type: "chart", title: "How satisfied customers are", analysisId: "sat" }, { id: "b2", type: "text", title: "What to do", markdown: "## Next\nRaise **prices** only for the [premium tier](https://x.test); the rest is price sensitive." }, { id: "b3", type: "executive_summary", analysisIds: ["sat"], text: "Satisfaction is flat." }] },
  snapshot: { sat, broken: { ...sat, error: { code: "no_data", message: "x" } } as AnalysisResult },
});
const storyDocs = docsFromStory({ project: P2, story: { id: "s1", title: "Pricing story", version: 2 }, doc: { scenes: [
  { id: "a", kind: "title", section: "main", title: "Pricing story", visual: { type: "none" } },
  { id: "b", kind: "finding", section: "main", kicker: "Finding 1", title: "Most buyers find the product too expensive", body: "Two in three say the price is the main barrier.", evidence: "significant", visual: { type: "chart", data: { base: 412 } } },
  { id: "c", kind: "recommendations", section: "main", title: "What we recommend", visual: { type: "bullets", items: ["Test a lower entry price", "Keep the premium tier"] } },
  { id: "d", kind: "finding", section: "appendix", title: "Appendix detail", body: "hidden price table", visual: { type: "none" } },
] as never } });
const quoteDocs = docsFromHighlights({ project: P2, redact: (t) => t.replace(/Maria/g, "[name]").replace(/\S+@\S+/g, "[email]"), reels: [{ id: "h1", name: "Price reactions", items: [
  { excerptId: "e1", snapshot: { quote: "Honestly it is too expensive for what you get, ask Maria at maria@x.com", speaker: "Maria", group: "Lapsed buyers", start: 754 } },
  { excerptId: "e2", snapshot: { quote: "  " } },
] }] });
const index = buildRepoIndex([...reportDocs, ...storyDocs, ...quoteDocs]);

test("a report gives its insights and its written text; an errored analysis gives nothing", () => {
  const finding = reportDocs.find((d) => d.kind === "finding")!;
  assert.equal(finding.text, sat.insights[0]);
  assert.equal(finding.title, "How satisfied customers are");
  assert.equal(finding.base, 11);
  assert.equal(reportDocs.filter((d) => d.kind === "finding").length, sat.insights.length);
  const text = reportDocs.find((d) => d.source.location === "What to do")!;
  assert.equal(text.text, "Next Raise prices only for the premium tier; the rest is price sensitive.");
  assert.ok(reportDocs.some((d) => d.title === "Executive summary" && d.text === "Satisfaction is flat."));
  assert.equal(citeRepo(finding), "Brand tracker 2026 · report “Q3 readout” v3 · How satisfied customers are · n = 11");
});

test("a story gives its main scenes, not the title slide or the appendix; a reel gives its quotes, redacted", () => {
  assert.deepEqual(storyDocs.map((d) => d.id), ["s1:2:b", "s1:2:c"]);
  assert.equal(storyDocs[0].base, 412);
  assert.equal(storyDocs[0].evidence, "significant");
  assert.equal(storyDocs[1].text, "Test a lower entry price Keep the premium tier");
  assert.equal(quoteDocs.length, 1);
  assert.equal(quoteDocs[0].text, "Honestly it is too expensive for what you get, ask [name] at [email]");
  assert.equal(citeRepo(quoteDocs[0]), "Pricing study · highlight reel “Price reactions” · [name], Lapsed buyers, at 12:34");
});

test("search ranks by words across projects, with a citation and a snippet on every hit", () => {
  const r = searchRepo(index, "price");
  assert.ok(r.total >= 3, String(r.total));
  assert.deepEqual(new Set(r.hits.map((h) => h.doc.project.id)), new Set(["p1", "p2"]));
  for (const h of r.hits) { assert.ok(h.citation.startsWith(h.doc.project.title)); assert.ok(h.snippet.length > 0); assert.deepEqual(h.matched, ["price"]); }
  assert.deepEqual(r.facets.projects.map((p) => p.id).sort(), ["p1", "p2"]);
  assert.equal(r.searched.documents, index.docs.length);
  assert.match(r.searched.method, /no meaning-based search/);
  /* "prices" and "price" are the same word; all words found beats one word found */
  const two = searchRepo(index, "expensive price barrier");
  assert.equal(two.hits[0].doc.id, "s1:2:b");
});

test("a quoted phrase must appear as written; filters narrow; no match says why", () => {
  const exact = searchRepo(index, '"too expensive"');
  assert.deepEqual(exact.hits.map((h) => h.doc.kind).sort(), ["quote", "story"]);
  assert.equal(searchRepo(index, '"too expensive"', { kinds: ["quote"] }).total, 1);
  assert.equal(searchRepo(index, "price", { projectIds: ["p1"] }).hits.every((h) => h.doc.project.id === "p1"), true);
  const filteredOut = searchRepo(index, "satisfaction", { kinds: ["quote"] });
  assert.equal(filteredOut.total, 0);
  assert.match(filteredOut.note!, /Clear a filter/);
  const miss = searchRepo(index, "cost");
  assert.equal(miss.total, 0);
  assert.match(miss.note!, /matches words, not meaning/);
  assert.match(searchRepo(index, "  ").note!, /Type what you are looking for/);
  assert.match(searchRepo(buildRepoIndex([]), "price").note!, /nothing to search yet/);
});

test("the same sentence in two published versions is one document, the newest", () => {
  const d = (v: number): RepoDoc => ({ id: `r:${v}`, kind: "finding", text: "Awareness rose.", title: "Awareness", project: P1, source: { type: "report", id: "r", name: "Tracker", version: v } });
  const i = buildRepoIndex([d(1), d(3), d(2)]);
  assert.equal(i.docs.length, 1);
  assert.equal(i.docs[0].source.version, 3);
});
