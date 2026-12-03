/**
 * INTELLIGENT MODE FOR ANALYTICS — the "Ask" tab (Data Analytics audit, Phase 5),
 * through the real UI against the in-process fake backend. The fake runs the REAL
 * reading engine (proposeFromText / parseAskOps / parseUndo) and the REAL apply
 * and undo code (lib/analyticsAskApply.ts) over an in-memory database, so what is
 * checked here is what the route does — except for the HTTP/auth shell around it.
 *
 *  1. a request becomes a PROPOSAL; nothing is saved until it is applied, and
 *     the screen says "Proposed — not applied"
 *  2. apply → "Done", the analyses exist (with the request recorded), and
 *     Undo takes exactly those back
 *  3. what repeats a saved analysis is Blocked with the reason, never saved twice
 *  4. "remove redundant analyses": repeats and tests a cross-tab carries; an
 *     analysis a report uses stays
 *  5. "best chart for each question": a pie on a multiple-choice question becomes
 *     horizontal bars with the reason; the person can swap for another valid chart;
 *     undo restores the original
 *  6. what is not understood / ambiguous is said, and nothing is invented
 *  7. management summary / animated report → the report builder's review,
 *     pre-filled; nothing is created from the Ask tab itself
 *  8. history survives a reload
 *
 * Needs `pnpm dev:studio` (3000).   node scripts/analytics-ask-test.mjs
 */
import { chromium } from "./lib/playwright.mjs";
import { navLabels } from "./lib/nav.mjs";
import assert from "node:assert/strict";
import { withTextVariables, textVariableMetadata, computeFrame, investigate, checkSnapshot, reportAnalysisIds, failedResult, adviseChart, buildDataset, runAnalysis, recommendCharts, DEFAULT_THEME, BUILT_IN_REPORT_TEMPLATES, BUILT_IN_DASHBOARD_TEMPLATES, applyTemplate, applyDashboardTemplate, dashboardAsTemplate, templateKind, reportPages, draftReport, regenerateScene, storyHtml, gateInterpretation, proposeFromText, parseAskOps, parseUndo, surveyKnownNames } from "../packages/analytics/dist/index.js";
import { applyOps, undoRecords } from "../apps/studio/lib/analyticsAskApply.ts";
import { memoryDb } from "./lib/memdb.mjs";
import { buildPptx, buildXlsx, isEmbeddableImage, buildReproducible, zipReproducible } from "../packages/analytics/dist/export/index.js";
import { spawnSync } from "node:child_process";
import { applySurveyActions, coerceSurveyActions } from "../packages/engine/dist/index.js";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { def, synthRows } from "../packages/analytics/dist/analyses/fixture.js";
import { variableMetadata } from "../packages/analytics/dist/dataset.js";
import { axTab } from "./lib/axNav.mjs";

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const SURVEY = "11111111-1111-4111-8111-111111111111";

/* ------------------------------------------------------------ fake backend */
const rows = synthRows(400);
const store = { analyses: [], charts: [], segments: [], themes: [], reports: [], shares: [], analysisVersions: [], reportVersions: [], reportTemplates: [], exports: 0, audit: [] };
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
/* M9: the definition with the plan the fake's PUT plan writes; the dataset carries the plan's text frames, as lib/analytics buildFor does */
const liveDef = { def };
const datasetOf = (spec, weighting = null) => withTextVariables(liveDef.def, buildDataset(liveDef.def, rows, { spec: spec ?? { environment: "LIVE", dataset: "all" }, weighting })).dataset;
const compute = (definition) => {
  const ds = datasetOf(definition.dataset, definition.weighting ?? null);
  const result = runAnalysis(definition, ds);
  const advice = adviseChart(definition, result, [...ds.byName.values()]);
  return { ...result, recommendations: advice.alternatives, advice };
};
const reportResults = (definition) => {
  const out = {};
  for (const id of reportAnalysisIds(definition)) { const a = store.analyses.find((x) => x.id === id && !x.deleted_at); if (!a) continue; try { if (store.failIds?.has(id)) throw new Error("boom"); out[id] = compute({ ...a.definition, id, name: a.name }); } catch { out[id] = { ...failedResult(a.name, a.definition.kind), recommendations: [] }; } }
  return out;
};
const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function fakeApi(route) {
  const req = route.request();
  const url = new URL(req.url());
  const m = req.method();
  const body = m === "POST" || m === "PUT" || m === "PATCH" ? JSON.parse(req.postData() || "{}") : {};
  const path = url.pathname.replace(`/api/surveys/${SURVEY}/analytics`, "").replace(/^\//, "").split("/").filter(Boolean);
  const [head, itemId, action] = path;
  const coll = (k) => store[k];
  /* §36 — report templates, and laying one over a report */
  if (head === "report-templates") {
    if (m === "GET") return json(route, { templates: [...BUILT_IN_REPORT_TEMPLATES.map((t) => ({ ...t, kind: "report" })), ...BUILT_IN_DASHBOARD_TEMPLATES, ...store.reportTemplates], available: true });
    if (m === "POST") {
      const src = store.reports.find((r) => r.id === body.fromReportId);
      // §42 — a dashboard's shape is its widgets and scenery, not blocks
      if (src?.kind === "dashboard") {
        const t = { id: uid(), builtIn: false, ...dashboardAsTemplate(body.name, src.definition, body.description) };
        store.reportTemplates.push(t);
        return json(route, { template: t }, 201);
      }
      const blocks = (src?.definition?.blocks ?? []).map((b) => {
        if (b.type === "panel_grid") return { ...b, panels: b.panels.map((pnl) => ({ ...pnl, analysisId: "" })) };
        const { analysisId, analysisIds, ...rest } = b; return { ...rest, placeholder: b.title ?? b.type };
      });
      const t = { id: uid(), name: body.name, description: body.description, builtIn: false, kind: "report", blocks };
      store.reportTemplates.push(t);
      return json(route, { template: t }, 201);
    }
    if (m === "DELETE") { store.reportTemplates = store.reportTemplates.filter((t) => t.id !== itemId); return json(route, { ok: true }); }
  }
  if (head === "reports" && action === "apply-template" && m === "POST") {
    const r = store.reports.find((x) => x.id === itemId);
    const t = [...BUILT_IN_REPORT_TEMPLATES, ...BUILT_IN_DASHBOARD_TEMPLATES, ...store.reportTemplates].find((x) => x.id === body.templateId);
    if (!r || !t) return json(route, { error: "Unknown template." }, 404);
    // §42 — the two kinds share a gallery, so a mismatch is refused rather
    // than left to produce a definition nothing can render
    const wantKind = r.kind === "dashboard" ? "dashboard" : "report";
    const gotKind = templateKind(t);
    if (wantKind !== gotKind) return json(route, { error: `That is a ${gotKind} template, and this is a ${wantKind}. Pick a ${wantKind} template.` }, 409);
    r.definition = wantKind === "dashboard" ? applyDashboardTemplate(t, r.definition) : applyTemplate(t, r.definition);
    store.audit.push("analytics.report_modified");
    return json(route, { definition: r.definition, appliedTemplate: t.name });
  }
  /* the report builder — the same engine calls the real route makes */
  if (head === "report-builder") {
    const vars = variableMetadata(def).filter((v) => !v.hidden);
    if (itemId === "draft") {
      store.drafts = (store.drafts ?? 0) + 1;
      const b = body.brief ?? {};
      const brief = { objective: String(b.objective ?? ""), audience: b.audience ?? "client", tone: b.tone ?? "plain", keyQuestions: b.keyQuestions ?? [], ...(b.analysisIds?.length ? { analysisIds: b.analysisIds } : {}), ...(b.includeTests === false ? { includeTests: false } : {}), ...(b.includeCrosstabs === false ? { includeCrosstabs: false } : {}), ...(b.maxItems ? { maxItems: b.maxItems } : {}) };
      if (!brief.objective && !brief.keyQuestions.length) return json(route, { error: "State the objective or at least one key question — the report is built around what you want to learn." }, 400);
      const live = store.analyses.filter((a) => !a.deleted_at && (!brief.analysisIds || brief.analysisIds.includes(a.id)));
      if (!live.length) return json(route, { error: "This survey has no saved analyses yet. Create the analyses first (the Analysis tab can create them from the analysis plan), then build the report." }, 409);
      const items = live.map((a) => { try { if (store.failIds?.has(a.id)) throw new Error("boom"); return { id: a.id, name: a.name, definition: { ...a.definition, id: a.id, name: a.name }, result: compute({ ...a.definition, id: a.id, name: a.name }) }; } catch { return { id: a.id, name: a.name, definition: a.definition, result: failedResult(a.name, a.definition.kind) }; } });
      let model = { status: "not_asked", detail: "Interpretation was not requested." }, interpretation = null;
      if (body.interpretation) {
        if (!store.fakeModel) model = { status: "no_model", detail: "No AI model is configured for this workspace, so no interpretation was written. Findings are unaffected." };
        else { const g = gateInterpretation(items, store.fakeModel); const kept = g.implications.length + g.recommendations.length; interpretation = kept ? g : null; model = { status: kept ? "gated" : "nothing", detail: `${kept} of ${g.offered} model sentences passed the number check${g.rejected.length ? `; dropped: ${g.rejected.map((r) => `“${r.text.slice(0, 60)}” (${r.reason})`).join(" | ")}` : ""}.` }; }
      }
      const draft = draftReport(brief, items, vars, { story: body.story === true, interpretation });
      return json(route, { ...draft, model, truncated: false, analysesRead: items.length });
    }
    if (itemId === "scene") {
      const r = store.reports.find((x) => x.id === body.reportId); const story = r?.definition?.story;
      if (!story) return json(route, { error: "This report has no story." }, 404);
      const items = store.analyses.filter((a) => !a.deleted_at).map((a) => ({ id: a.id, name: a.name, definition: { ...a.definition, id: a.id, name: a.name }, result: compute({ ...a.definition, id: a.id, name: a.name }) }));
      const out = regenerateScene(story, body.sceneId, items, vars);
      return "error" in out ? json(route, { error: out.error }, 409) : json(route, { scene: out.scene });
    }
    if (itemId === "story") {
      const r = store.reports.find((x) => x.id === body.reportId); const story = r?.definition?.story;
      if (!story?.scenes?.length) return json(route, { error: "This report has no story to export. Build one with the report builder first." }, 404);
      const results = reportResults({ story }); const chk = checkSnapshot({ story }, results);
      if (!chk.ok) return json(route, { error: `The story cannot be exported yet: ${chk.problems.join(" ")}`, code: "story_blank" }, 409);
      store.lastStoryExport = { narration: body.narration === true };
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "content-disposition": 'attachment; filename="story.html"', "x-rescript-export-notes": encodeURIComponent(JSON.stringify([body.narration ? "No speech provider is configured, so the story was exported without narration." : "Exported without narration.", `${story.scenes.filter((s) => !s.hidden).length} scenes, from the latest computed results.`])), "access-control-expose-headers": "x-rescript-export-notes, content-disposition" }, body: storyHtml(story, { results }) });
    }
  }
  /* Intelligent Mode — the real reading engine and the real apply/undo code over the fake store */
  if (head === "intelligent" && m === "POST") {
    const dataset = { environment: "LIVE", dataset: "all" };
    const vars = variableMetadata(def);
    const db = memoryDb({ analytics_analyses: store.analyses, analytics_analysis_versions: store.analysisVersions, analytics_charts: store.charts, analytics_reports: store.reports });
    const contextFor = async (needResults) => {
      const analyses = store.analyses.filter((a) => !a.deleted_at).map((a) => ({ id: a.id, name: a.name, definition: { ...a.definition, id: a.id, name: a.name } }));
      const reports = store.reports.filter((r) => !r.deleted_at && r.kind === "report").map((r) => ({ id: r.id, name: r.name, definition: r.definition }));
      const results = {};
      if (needResults) for (const a of analyses) results[a.id] = compute(a.definition);
      return { variables: vars, known: surveyKnownNames(def, vars), analyses, reports, results, dataset };
    };
    if (itemId === "propose") {
      store.proposes = (store.proposes ?? 0) + 1;
      const request = String(body.request ?? "").trim();
      if (!request) return json(route, { error: "Say what you want done, for example: “cross-tabs of satisfaction by age and gender”." }, 400);
      return json(route, { ...proposeFromText(request, await contextFor(true)), model: store.aiOff ? { status: "ai_off", detail: "AI is off for this project: it runs in Internal mode, so nothing is sent to a language model. The engine's own results and wording are unaffected. Change it in the project's AI setting." } : { status: "not_asked", detail: "" } });
    }
    if (itemId === "apply") {
      const { ops, rejected } = parseAskOps(body.ops);
      if (!ops.length) return json(route, { error: rejected[0] ?? "There is nothing to apply." }, 400);
      store.lastApplyOps = ops;
      const applied = await applyOps(db, SURVEY, "1.0", "u1", ops, dataset, String(body.request ?? ""), contextFor);
      for (const a of applied) if (a.status === "done") store.audit.push("analytics.intelligent_applied");
      return json(route, { applied, rejected });
    }
    if (itemId === "undo") {
      const records = parseUndo(body.records);
      if (!records.length) return json(route, { error: "There is nothing to undo." }, 400);
      return json(route, { undone: await undoRecords(db, SURVEY, "u1", records) });
    }
  }
  /* M9: text frames — the list with reports, a preview, and PUT plan through the engine's own actions */
  if (head === "text-frames" && !itemId && m === "GET") { const ds = datasetOf({ environment: url.searchParams.get("environment") ?? "LIVE", dataset: "all" }); const frames = liveDef.def.research?.analysisPlan?.textFrames ?? []; return json(route, { frames, reports: frames.map((f) => computeFrame(ds, f).report), textVariables: ds.variables.filter((v) => v.role === "text" && !v.derived && !v.hidden).map((v) => ({ name: v.name, label: v.label, questionCode: v.questionCode ?? null })), revision: store.revision ?? 1, n: ds.cases.length }); }
  if (head === "text-frames" && itemId === "preview" && m === "POST") return json(route, { report: computeFrame(datasetOf(body.dataset), body.frame).report, n: rows.length });
  if (head === "plan" && !itemId && m === "PUT") {
    const { actions, rejected } = coerceSurveyActions(body.actions, 50);
    if (!actions.length) return json(route, { error: rejected.map((r) => r.reason).join("; ") || "No actions." }, 400);
    const out = applySurveyActions(liveDef.def, actions);
    const results = out.results.map((r) => ({ op: r.op, ok: r.ok, description: r.description, ...(r.error ? { error: r.error } : {}) }));
    if (!out.results.some((r) => r.ok)) return json(route, { error: out.errors.join(" ") || "Nothing could be applied.", results }, 400);
    liveDef.def = out.def; store.revision = (store.revision ?? 1) + 1;
    return json(route, { ok: true, plan: liveDef.def.research?.analysisPlan ?? null, revision: store.revision, results, warnings: out.warnings ?? [], savedAt: now() });
  }
  if (head === "variables") { const own = variableMetadata(liveDef.def); return json(route, { variables: [...own.filter((v) => !v.hidden), ...textVariableMetadata(liveDef.def, own)], counts: { LIVE: rows.length, TEST: 0 }, surveyVersion: "1.0", revision: store.revision ?? 1 }); }
  if (head === "home") return json(route, { analyses: store.analyses.filter((a) => !a.deleted_at), charts: store.charts, reports: store.reports.filter((r) => !r.deleted_at), shares: store.shares.filter((s) => !s.revoked_at) });
  /* M6: the analysis agent — the real engine over the fixture rows, as the route runs it */
  if (head === "investigate" && m === "POST") { const ds = buildDataset(def, rows, { spec: body.dataset }); return json(route, { investigation: investigate(ds, body.outcome ? { outcome: body.outcome, question: body.question } : { question: body.question }, { dataset: body.dataset }) }); }
  /* M8: the reproducible export — the real package and zip, as the route builds them */
  if (head === "reproduce" && m === "POST") { const ds = buildDataset(def, rows, { spec: body.definition.dataset }); const pkg = buildReproducible(body.definition, ds, runAnalysis(body.definition, ds), { title: body.definition.name }); const zip = await zipReproducible(pkg); store.exports++; return route.fulfill({ status: 200, body: Buffer.from(zip), headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="repro.zip"`, "x-rescript-repro": encodeURIComponent(JSON.stringify({ scripted: pkg.scripted, checks: pkg.checks.length, rows: pkg.rows, notes: pkg.notes })), "access-control-expose-headers": "x-rescript-repro, content-disposition" } }); }
  if (head === "run") { try { if (store.failRunNames?.has(body.definition?.name)) throw new Error("boom"); return json(route, { result: compute(body.definition) }); } catch (e) { return json(route, { error: "The analysis could not be computed. Check that its variables exist in this survey and have answers, then try again. (ref abc123)" }, 500); } }
  if (head === "export") {
    store.exports++;
    let report, results;
    if (body.reportId) { const r = store.reports.find((x) => x.id === body.reportId); report = r.definition; results = body.version ? store.reportVersions.find((v) => v.report_id === r.id && v.version === body.version).snapshot : reportResults(r.definition); }
    else { const a = body.analysisId ? store.analyses.find((x) => x.id === body.analysisId) : { id: "adhoc", name: body.definition.name, definition: body.definition }; const res = compute({ ...a.definition, name: a.name }); results = { [a.id]: res }; report = { title: a.name, mode: "live", blocks: [{ id: "c", type: "chart", analysisId: a.id, chart: body.chart ?? { type: res.recommendedCharts[0], options: {} } }, ...res.tables.map((t, i) => ({ id: `t${i}`, type: "table", analysisId: a.id, tableId: t.id }))] }; }
    /*
     * §43 — the same validation the real route does, so the test exercises the
     * path a customer's deck actually takes. AX_DEBUG_IMG prints what arrived
     * and which blocks the export is building from: the first version of this
     * check passed while exporting an UNSAVED report that contained no map at
     * all, and that is what showed it.
     */
    const images = {};
    for (const [blockId, uri] of Object.entries(body.images ?? {}).slice(0, 40)) {
      const okImg = isEmbeddableImage(uri);
      if (process.env.AX_DEBUG_IMG) console.log("  [img]", blockId, typeof uri === "string" ? `${uri.slice(0, 32)}… len=${uri.length}` : typeof uri, "accepted:", okImg);
      if (typeof blockId === "string" && blockId.length <= 64 && okImg) images[blockId] = uri;
    }
    if (process.env.AX_DEBUG_IMG) console.log("  [img] blocks being exported:", (report.blocks ?? []).map((b) => `${b.id}:${b.type}`).join(", "));
    const chk = checkSnapshot(report, results);
    const withData = reportAnalysisIds(report).filter((id) => results[id] && !results[id].error && (results[id].base?.n ?? 0) > 0);
    if (reportAnalysisIds(report).length && !withData.length) return json(route, { error: `Nothing to export. ${chk.problems.join(" ")}` }, 409);
    if (store.breakExport) return json(route, { error: "The export could not be built. Nothing was downloaded. Try again, or export a single analysis; if it keeps failing quote reference abc123 to support." }, 500);
    const buf = body.format === "xlsx" ? await buildXlsx({ report, results, theme: DEFAULT_THEME, settings: body.settings }) : await buildPptx({ report, results, theme: DEFAULT_THEME, settings: body.settings, images });
    store.lastExport = { format: body.format ?? "pptx", bytes: buf.length, images: Object.keys(images).length, mapNote: buf.toString("latin1").includes("Shown as ranked bars"), hasMedia: /ppt\/media\/image/.test(buf.toString("latin1")) };
    if (process.env.AX_SHOTS && Object.keys(images).length) (await import("node:fs")).writeFileSync(`${process.env.AX_SHOTS}/map-deck.pptx`, buf);
    return route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { ...(chk.problems.length ? { "x-rescript-export-notes": encodeURIComponent(JSON.stringify(chk.problems)) } : {}), "access-control-expose-headers": "x-rescript-export-notes", "content-disposition": `attachment; filename="x.${body.format ?? "pptx"}"` }, body: buf });
  }
  if (head === "reports" && itemId && action === "publish") {
    const r = store.reports.find((x) => x.id === itemId); const version = (r.published_version ?? 0) + 1;
    const snapshot = reportResults(r.definition);
    const chk = checkSnapshot(r.definition, snapshot);
    if (!chk.ok && body.force !== true) return json(route, { error: `Not published. ${chk.problems.join(" ")}`, problems: chk.problems, canForce: true }, 409);
    store.reportVersions.push({ id: uid(), report_id: r.id, version, definition: r.definition, theme: DEFAULT_THEME, snapshot, dataset: { responses: chk.responses }, published_at: now(), note: body.note ?? null });
    r.published_version = version; store.audit.push("analytics.report_published");
    return json(route, { version, publishedAt: now() });
  }
  if (head === "reports" && itemId && action === "results") {
    const r = store.reports.find((x) => x.id === itemId); const v = url.searchParams.get("version");
    if (v) { const rv = store.reportVersions.find((x) => x.report_id === r.id && x.version === Number(v)); return json(route, { mode: "snapshot", version: rv.version, definition: rv.definition, theme: rv.theme, results: rv.snapshot, publishedAt: rv.published_at }); }
    return json(route, { mode: "live", definition: r.definition, theme: DEFAULT_THEME, results: reportResults(r.definition), computedAt: now() });
  }
  if (action === "versions") return json(route, { versions: (head === "analyses" ? store.analysisVersions.filter((v) => v.analysis_id === itemId) : store.reportVersions.filter((v) => v.report_id === itemId)).sort((a, b) => b.version - a.version) });
  if (action === "access") return json(route, { events: [] });
  /* the rail's verbs (route: POST analyses/reorder, POST analyses/<id>/duplicate; PUT accepts position) */
  if (head === "analyses" && itemId === "reorder" && m === "POST") { let pos = 0; for (const id of body.ids) { const a = store.analyses.find((x) => x.id === id); if (a) a.position = pos++; } return json(route, { ok: true, ordered: pos }); }
  if (head === "analyses" && action === "duplicate" && m === "POST") {
    const src = store.analyses.find((x) => x.id === itemId); if (!src) return json(route, { error: "Unknown item." }, 404);
    const name = body.name?.trim() || `${src.name} (copy)`;
    const row = { id: uid(), survey_id: SURVEY, created_at: now(), updated_at: now(), name, kind: src.kind, definition: { ...src.definition, name }, version: 1, position: null };
    store.analyses.push(row); store.analysisVersions.push({ analysis_id: row.id, version: 1, definition: row.definition, summary: `Duplicated from “${src.name}”`, created_at: now() }); store.audit.push("analytics.analysis_created");
    return json(route, { item: row }, 201);
  }
  if (!store[head]) return json(route, { error: "Unknown analytics endpoint." }, 404);
  if (m === "GET" && !itemId) {
    const kind = url.searchParams.get("kind");
    const items = coll(head).filter((x) => !x.deleted_at && (!kind || x.kind === kind));
    // analyses: arranged first in their order, then newest first — the route's ORDER BY
    if (head === "analyses") items.sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || (a.updated_at < b.updated_at ? 1 : -1));
    return json(route, { items });
  }
  if (m === "GET") return json(route, { item: coll(head).find((x) => x.id === itemId) });
  if (m === "POST") {
    const row = { id: uid(), survey_id: SURVEY, created_at: now(), updated_at: now() };
    if (head === "analyses") { Object.assign(row, { name: body.name, kind: body.definition.kind, definition: { ...body.definition, name: body.name }, version: 1 }); store.analysisVersions.push({ analysis_id: row.id, version: 1, definition: row.definition, summary: "Created", created_at: now() }); store.audit.push("analytics.analysis_created"); }
    if (head === "charts") { Object.assign(row, { analysis_id: body.analysisId, name: body.name, spec: body.spec, theme_id: body.themeId ?? null, style_version: 1 }); store.audit.push("analytics.chart_created"); }
    if (head === "segments") Object.assign(row, { kind: body.kind ?? "segment", name: body.name, description: body.description, color: body.color, condition: body.condition });
    if (head === "themes") Object.assign(row, { name: body.name, theme: body.theme, survey_id: body.scope === "survey" ? SURVEY : null, customer_id: "c" });
    if (head === "reports") Object.assign(row, { kind: body.kind ?? "report", name: body.name, mode: body.mode ?? "live", theme_id: null, published_version: null, definition: body.definition ?? (body.kind === "dashboard" ? { title: body.name, widgets: [], crossFilter: true } : { title: body.name, mode: "live", blocks: [{ id: "cover", type: "cover", title: body.name }] }) });
    if (head === "shares") { const r = store.reports.find((x) => x.id === body.reportId); if (!r.published_version) return json(route, { error: "Publish the report before sharing it — a share link always points at a published version." }, 409); Object.assign(row, { report_id: body.reportId, token: uid().replace(/-/g, "") + "tok", access: body.access ?? "link", permission: body.permission ?? "viewer", report_version: body.pinVersion ? r.published_version : null, has_password: !!body.password, password: body.password ?? null, expires_at: body.expiresAt ?? null, revoked_at: null, allowed_emails: body.emails ?? [], view_count: 0, label: body.label ?? null }); store.audit.push("analytics.report_shared"); }
    coll(head).push(row);
    return json(route, { item: row }, 201);
  }
  if (m === "PUT") {
    const row = coll(head).find((x) => x.id === itemId);
    if (head === "analyses" && body.definition) { const strip = (d) => { const { formatting: _f, ...o } = d.options ?? {}; return JSON.stringify({ ...d, name: 0, options: o }); }; const changed = strip(row.definition) !== strip(body.definition); row.definition = body.definition; if (changed) { row.version++; store.analysisVersions.push({ analysis_id: row.id, version: row.version, definition: body.definition, created_at: now() }); } }
    if (head === "analyses" && (body.position === null || typeof body.position === "number")) row.position = body.position;
    if (head === "charts" && body.spec) { row.spec = body.spec; row.style_version++; }
    for (const k of ["name", "definition", "mode", "condition", "theme", "description", "color"]) if (body[k] !== undefined && !(head === "analyses" && k === "definition")) row[k] = body[k];
    if (body.themeId !== undefined) row.theme_id = body.themeId;
    row.updated_at = now();
    return json(route, { item: row });
  }
  if (m === "PATCH") { const row = coll(head).find((x) => x.id === itemId); if (body.revoke) { row.revoked_at = now(); store.audit.push("analytics.share_revoked"); } if (body.reshare) { row.revoked_at = null; row.token = uid().replace(/-/g, "") + "tok"; } for (const k of ["access", "permission"]) if (body[k]) row[k] = body[k]; if (body.expiresAt !== undefined) row.expires_at = body.expiresAt; return json(route, { item: row }); }
  if (m === "DELETE") { const row = coll(head).find((x) => x.id === itemId); if (head === "shares") row.revoked_at = now(); else row.deleted_at = now(); return json(route, { ok: true }); }
  return json(route, { error: "unhandled" }, 500);
}

/** The public door, mirroring rescript_resolve_share: revoked / expired / password / snapshot only. */
async function fakeShare(route) {
  const req = route.request(); const url = new URL(req.url());
  const token = url.pathname.split("/").pop();
  const s = store.shares.find((x) => x.token === token);
  if (!s) return json(route, { error: "This link is not valid." }, 404);
  const r = store.reports.find((x) => x.id === s.report_id);
  if (s.revoked_at) return json(route, { error: "This shared report has been revoked by its owner.", status: "revoked" }, 410);
  if (s.expires_at && new Date(s.expires_at) < new Date()) return json(route, { error: "This shared link has expired.", status: "expired" }, 410);
  const pw = req.headers()["x-share-password"];
  if (s.password && pw !== s.password) return json(route, { error: pw ? "That password is not correct." : "This report is password protected.", status: "password", reportName: r.name }, 401);
  const v = store.reportVersions.filter((x) => x.report_id === r.id).find((x) => x.version === (s.report_version ?? r.published_version));
  if (!v) return json(route, { error: "This report is not available.", status: "unpublished" }, 404);
  if (req.method() === "POST") {
    if (s.permission !== "download") return json(route, { error: "Downloads are not enabled for this shared report.", status: "no_download" }, 403);
    const body = JSON.parse(req.postData() || "{}");
    const buf = body.format === "xlsx" ? await buildXlsx({ report: v.definition, results: v.snapshot, theme: v.theme }) : await buildPptx({ report: v.definition, results: v.snapshot, theme: v.theme });
    store.lastShareDownload = { format: body.format, bytes: buf.length };
    return route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "content-disposition": `attachment; filename="r.${body.format}"` }, body: buf });
  }
  s.view_count++;
  return json(route, { report: { name: r.name, title: v.definition.title, subtitle: v.definition.subtitle, blocks: v.definition.blocks, story: v.definition.story ?? null, widgets: v.definition.widgets ?? null, hero: v.definition.hero ?? null, bands: v.definition.bands ?? null, viewerSegments: v.definition.viewerSegments ?? [], branding: v.definition.branding ?? {} }, theme: v.theme, results: v.snapshot, version: v.version, publishedAt: v.published_at, mode: "snapshot", dataset: v.dataset, permission: s.permission });
}

/* ------------------------------------------------------------ browser */
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.error("PAGE ERROR:", e.message));
/*
 * One dialog handler for the whole run. `promptAnswer` lets a test decide what
 * a prompt() should return — Playwright allows only ONE handler, so a
 * `page.once` alongside this one throws "already handled" rather than winning.
 */
let promptAnswer = "";
let confirmAnswer = true; const dialogs = [];
page.on("dialog", (d) => { dialogs.push(`${d.type()}: ${d.message()}`); if (d.type() === "confirm" && !confirmAnswer) return d.dismiss(); return d.accept(d.type() === "prompt" ? promptAnswer : undefined); });
const user = { userId: "u1", userCode: "U-0001", name: "Ana Lyst", email: "ana@example.com", platformRole: "user", isPlatformAdmin: false, sessionId: "s1", unread: 0, policies: { heartbeatSeconds: 600 } };
await page.route("**/api/auth/me", (r) => json(r, user));
await page.route("**/api/auth/heartbeat**", (r) => json(r, { ok: true }));
await page.route("**/api/surveys", (r) => json(r, { surveys: [{ id: SURVEY, code: "SYN", title: "Synthetic Study 2026", status: "live", myRole: "owner", roleSource: "owner", updated_at: now(), version: "1.0" }] }));
/* a handler that throws would leave its request pending for ever (and the page never idle): say what failed and answer 500 */
const guarded = (route) => fakeApi(route).catch((e) => { console.log(`  !!   the fake backend failed on ${route.request().method()} ${new URL(route.request().url()).pathname}: ${e.message}`); return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: e.message }) }).catch(() => {}); });
await page.route(`**/api/surveys/${SURVEY}/analytics/**`, guarded);
await page.route(`**/api/surveys/${SURVEY}/analytics`, guarded);
await page.route("**/api/share/**", fakeShare);

const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
/* AX_SHOTS=<dir> writes a screenshot at each named point — for visual review, not assertions */
const shot = async (name) => { if (process.env.AX_SHOTS) await page.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png`, fullPage: false }); };
const count = (sel) => page.$$eval(sel, (es) => es.length);


const mkAnalysis = (name, { env = "LIVE", kind = "descriptive", variables = ["SAT"], extra = {} } = {}) => {
  const id = uid(); const definition = { name, kind, dataset: { environment: env, dataset: "all" }, variables, ...extra };
  const row = { id, survey_id: SURVEY, created_at: now(), updated_at: now(), name, kind, definition, version: 1, position: null };
  store.analyses.push(row); store.analysisVersions.push({ analysis_id: id, version: 1, definition, summary: "", created_at: now() });
  return row;
};
const mkReport = (name, definition) => {
  const row = { id: uid(), survey_id: SURVEY, created_at: now(), updated_at: now(), kind: "report", name, mode: "live", theme_id: null, published_version: null, definition };
  store.reports.push(row); return row;
};
const openReports = async () => { await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" }); await page.waitForSelector('[data-testid="ax-workspace"]'); await axTab(page, "reports"); };
const openReport = async (name) => { await openReports(); await page.click(`[data-testid="ax-report-card"]:has-text("${name}")`); await page.waitForSelector('[data-testid="ax-report-builder"]'); };
const exportNow = async () => { await page.click('[data-testid="ax-report-export"]'); await page.waitForSelector('[data-testid="ax-export-dialog"]'); };

/* ------------------------------------------------------------------ 1 */

/* ------------------------------------------------------------------ seed */
const sat = mkAnalysis("Overall satisfaction", { variables: ["SAT"] });
const consider = mkAnalysis("Brands considered", { variables: ["CONSIDER"] });
const region = mkAnalysis("Region", { variables: ["REGION"] });

/* ------------------------------------------------------------------ M6: the analysis agent (Level 5 Phase 3) */
async function agentChecks() {
  console.log("\nM6 — the analysis agent");
  const before = store.analyses.filter((a) => !a.deleted_at).length;
  await openAsk();
  await page.fill('[data-testid="ax-ask-input"]', "why is the sky blue");
  await page.click('[data-testid="ax-investigate-go"]');
  await page.waitForSelector('[data-testid="ax-investigate-refusal"]');
  assert.match(await text('[data-testid="ax-investigate-refusal"]'), /does not name anything measured/);
  await page.click('[data-testid="ax-investigate-candidate"][data-name="SAT"]');
  await page.waitForSelector('[data-testid="ax-investigation"][data-outcome="SAT"]');
  ok("a question that names nothing measured is not guessed at: the agent asks which variable, and picking one starts the investigation");

  await page.fill('[data-testid="ax-ask-input"]', "what is behind overall satisfaction?");
  await page.click('[data-testid="ax-investigate-go"]');
  await page.waitForFunction(() => /Gender/.test(document.querySelector('[data-testid="ax-investigation-headline"]')?.textContent ?? ""));
  assert.match(await text('[data-testid="ax-investigation-headline"]'), /differs most by Gender \(Female 3\.\d\d vs Male 3\.\d\d\) and moves most with/);
  const actions = await page.$$eval('[data-testid="ax-investigation-step"]', (es) => es.map((e) => e.getAttribute("data-action")));
  assert.deepEqual(actions, ["understand", "describe", "screen", "pairwise", "adjust", "drivers", "account"]);
  assert.match(await text('[data-testid="ax-investigation-stopped"]'), /7 of 12 steps on 400 responses\. Stopped because nothing found leads further/);
  assert.match(await text('[data-testid="ax-investigation-cautions"]'), /associations in survey answers, not causes/);
  assert.equal(store.analyses.filter((a) => !a.deleted_at).length, before, "an investigation saves nothing");
  ok("“what is behind overall satisfaction?” runs seven steps, names the planted gender gap and the drivers, says why it stopped and that these are not causes; nothing is saved");

  /* a point's citation opens the step it rests on, with its numbers */
  await page.click('[data-testid="ax-investigation-point"]:has-text("differs by Country") [data-testid="ax-investigation-cite"] >> nth=-1');
  const openStep = page.locator('[data-testid="ax-investigation-step"][open]');
  assert.equal(await openStep.getAttribute("data-action"), "pairwise");
  assert.match(await openStep.textContent(), /Why:.*8 groups.*Did:.*Every pair of Country groups.*France vs UK.*holds/s);
  ok("a point's step link opens the step behind it: why it was taken, what was done, and the pair that holds after correction");

  await page.click('[data-testid="ax-investigation-save-all"]');
  await page.waitForSelector('[data-testid="ax-investigation-saved"]');
  const n = store.analyses.filter((a) => !a.deleted_at).length - before;
  assert.ok(n >= 5, `saved ${n}`);
  assert.match(await text('[data-testid="ax-investigation-saved"]'), new RegExp(`${n} of ${n} saved`));
  const savedDefs = store.analyses.slice(-n).map((a) => a.definition);
  assert.ok(savedDefs.every((d) => d.options?.agent === true && /From the investigation/.test(d.notes ?? "")));
  for (const d of savedDefs) { const r = compute(d); assert.equal(r.error, undefined, `${d.name}: ${r.error?.message}`); }
  ok(`“Save the analyses behind this” saves ${n} ordinary analyses, each marked as coming from the investigation, and each computes`);
}
const R = mkReport("Quarterly report", { title: "Quarterly report", mode: "live", blocks: [
  { id: "b-brands", type: "chart", title: "Brands considered", analysisId: consider.id, chart: { type: "pie", options: {} } },
  { id: "b-sat", type: "chart", title: "Overall satisfaction", analysisId: sat.id, chart: { type: "bar_vertical", options: {} } },
] });
const openAsk = async () => { await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" }); await page.waitForSelector('[data-testid="ax-workspace"]'); await axTab(page, "ask"); await page.waitForSelector('[data-testid="ax-ask"]'); };
const ask = async (t) => { await page.fill('[data-testid="ax-ask-input"]', t); await page.click('[data-testid="ax-ask-propose"]'); await page.waitForSelector('[data-testid="ax-ask-review"]'); await page.waitForFunction((x) => !document.querySelector('[data-testid="ax-ask-propose"]').textContent.includes("Reading"), null); };
const items = () => page.$$eval('[data-testid="ax-ask-item"]', (es) => es.map((e) => ({ text: e.textContent.replace(/\s+/g, " ").trim(), status: e.getAttribute("data-status"), op: e.getAttribute("data-op") })));
/* a cold dev server compiles /analytics on its first request, which can take longer than a page load is given: wait for it once */
const warm = () => page.goto(`${STUDIO}/analytics`, { waitUntil: "domcontentloaded", timeout: 240000 }).catch(() => {});

/* ------------------------------------------------------------------ M7: more models (Level 5 Phase 3) */
async function modelChecks() {
  console.log("\nM7 — more models");
  const ord = mkAnalysis("Satisfaction, ordinal model", { kind: "regression", variables: ["SAT", "GENDER", "ITEMS_c"], extra: { options: { model: "ordinal" } } });
  const map = mkAnalysis("Country by satisfaction, map", { kind: "correspondence", variables: ["COUNTRY", "SAT"] });
  const tree = mkAnalysis("Who is satisfied, tree", { kind: "tree", variables: ["SAT", "REGION", "GENDER", "AGE", "COUNTRY"] });
  await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" }); await page.waitForSelector('[data-testid="ax-workspace"]');
  await axTab(page, "analysis");
  const tab = (name) => page.click(`[data-testid="ax-result"] .ax-tab:has-text("${name}")`);
  const open = async (row, expect) => {
    await page.click(`[data-testid="ax-rail-item"][data-id="${row.id}"]`);
    await page.waitForFunction((n) => (document.querySelector('[data-testid="ax-result"] .ax-result-title')?.textContent ?? "") === n, row.name);
    await tab("Tables");
    await page.waitForFunction((t) => (document.querySelector('[data-testid="ax-result"]')?.textContent ?? "").includes(t), expect);
    return text('[data-testid="ax-result"]');
  };
  const o = await open(ord, "Cut points between the levels");
  assert.match(o, /odds of a higher Overall satisfaction/);
  assert.match(o, /Is the effect the same at every cut of the scale/);
  ok("an ordinal regression opens with its odds ratios, the cut points between the levels and the per-cut check");

  const m = await open(map, "Points on the map");
  assert.match(m, /% of association/);
  await tab("Chart");
  await page.waitForSelector('[data-testid="ax-result"] [data-testid="ax-chart-origin"]');
  const labels = await page.$$eval('[data-testid="ax-result"] svg text', (es) => es.map((e) => e.textContent));
  assert.ok(labels.includes("Germany") && labels.includes("France"), labels.slice(0, 30).join("|"));
  /* the map is centred on the origin (that one unit is the same length on both axes follows from the drawing code and is not measured here) */
  const unit = await page.$eval('[data-testid="ax-result"] [data-testid="ax-chart-origin"]', (g) => { const [v, h] = g.querySelectorAll("line"); return { vx: +v.getAttribute("x1"), vy1: +v.getAttribute("y1"), vy2: +v.getAttribute("y2"), hy: +h.getAttribute("y1"), hx1: +h.getAttribute("x1"), hx2: +h.getAttribute("x2") }; });
  assert.ok(Math.abs(unit.vx - (unit.hx1 + unit.hx2) / 2) < 1 && Math.abs(unit.hy - (unit.vy1 + unit.vy2) / 2) < 1, "the origin is the centre of the plot");
  ok("a correspondence map opens with its dimensions and points; the chart is drawn through the origin with every row and column labelled");

  const t = await open(tree, "The segments the tree ends in");
  assert.match(t, /The splits, in the order they were made.*Everyone.*Gender/);
  assert.match(t, /describes this sample: it was not pruned or checked on respondents held back/);
  ok("a segmentation tree opens with its segments, its splits (gender first) and the note that it was not checked on held-back respondents");
}
if (process.env.ASK_ONLY === "models") { await warm(); await modelChecks(); console.log(`\n${passed} checks passed`); await browser.close(); process.exit(0); }
/* ------------------------------------------------------------------ M8: the reproducible export (Level 5 Phase 3) */
async function reproChecks() {
  console.log("\nM8 — the reproducible export");
  const row = mkAnalysis("Satisfaction by gender, test", { kind: "test", variables: ["SAT", "GENDER"], extra: { options: { test: "t_welch" } } });
  const nps = mkAnalysis("NPS score", { kind: "nps", variables: ["NPS"] });
  await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" }); await page.waitForSelector('[data-testid="ax-workspace"]');
  await axTab(page, "analysis");
  const download = async (r) => {
    await page.click(`[data-testid="ax-rail-item"][data-id="${r.id}"]`);
    await page.waitForFunction((n) => (document.querySelector('[data-testid="ax-result"] .ax-result-title')?.textContent ?? "") === n, r.name);
    await page.click('[data-testid="ax-stage-export"]');
    await page.waitForSelector('[data-testid="ax-export-reproduce"]');
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="ax-export-reproduce"]')]);
    const JSZip = createRequire(new URL("../packages/analytics/package.json", import.meta.url))("jszip");
    const zip = await JSZip.loadAsync(readFileSync(await dl.path()));
    const dir = mkdtempSync(join(tmpdir(), "repro-ui-"));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    for (const n of names) writeFileSync(join(dir, n.split("/").pop()), await zip.files[n].async("nodebuffer"));
    return { dir, names: names.map((n) => n.split("/").pop()).sort(), msg: await text('[data-testid="ax-msg"]') };
  };
  const a = await download(row);
  assert.deepEqual(a.names, ["README.md", "analysis.json", "codebook.json", "data.csv", "expected.json", "reproduce.py", "spec.json"]);
  assert.match(a.msg, /400 cases.*reproduce\.py, which recomputes 2 of them/);
  assert.equal(readFileSync(join(a.dir, "data.csv"), "utf8").trim().split("\n").length, 401);
  ok("Export → Reproducible folder downloads a zip of seven files with the 400 cases, and says the script recomputes 2 numbers");
  const py = spawnSync("python3", ["-c", "import pandas, scipy, statsmodels"]);
  if (py.status === 0) {
    const r = spawnSync("python3", [join(a.dir, "reproduce.py")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /2 of 2 numbers reproduced/);
    ok("the downloaded folder's reproduce.py, run with python3, reproduces both numbers with scipy");
  } else console.log("  --   python3 with pandas, scipy and statsmodels is not installed here: the downloaded script was not run");
  const b = await download(nps);
  assert.match(b.msg, /The script does not recompute this analysis: .*“nps”/);
  ok("an analysis the script does not cover still downloads its cases and numbers, and the screen says the script does not recompute it");
}
if (process.env.ASK_ONLY === "repro") { await warm(); await reproChecks(); console.log(`\n${passed} checks passed`); await browser.close(); process.exit(0); }
/* ------------------------------------------------------------------ M9: open text to numbers (Level 5 Phase 3) */
async function textChecks() {
  console.log("\nM9 — open text to numbers");
  await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" }); await page.waitForSelector('[data-testid="ax-workspace"]');
  await axTab(page, "text");
  await page.waitForSelector('[data-testid="ax-text-frames"]');
  assert.match(await text('[data-testid="ax-tf-empty"]'), /No frames yet.*1 open-ended question.*Q11/);
  await page.click('[data-testid="ax-tf-new"]');
  await page.fill('[data-testid="ax-tf-name"]', "why");
  await page.fill('[data-testid="ax-tf-lines"]', "PRICE | Price | expensive, value | MONEY\nSERVICE | Service | service, support\nBAD | Broken |");
  await page.click('[data-testid="ax-tf-preview"]');
  assert.match(await text('[data-testid="ax-tf-error"]'), /Line 3 \(BAD\): no words to look for/);
  await page.fill('[data-testid="ax-tf-lines"]', "PRICE | Price | expensive, value | MONEY\nSERVICE | Service | service, support");
  await page.click('[data-testid="ax-tf-preview"]');
  await page.waitForSelector('[data-testid="ax-tf-preview-report"] [data-testid="ax-tf-coverage"]');
  const cov = await text('[data-testid="ax-tf-preview-report"] [data-testid="ax-tf-coverage"]');
  const m1 = /(\d+) wrote something; (\d+) \((\d+)%\) given a code; (\d+) did not/.exec(cov);
  assert.ok(m1 && Number(m1[2]) + Number(m1[4]) === Number(m1[1]) && Number(m1[4]) > 0, cov);
  assert.match(await text('[data-testid="ax-tf-preview-report"] [data-testid="ax-tf-variables"]'), /WHY_PRICE, WHY_SERVICE, WHY_NET_MONEY, WHY_UNCODED, WHY_CODES/);
  const uncoded = await page.$eval('[data-testid="ax-tf-preview-report"] [data-testid="ax-tf-uncoded"]', (e) => e.textContent);
  assert.match(uncoded, /slow delivery problem/); assert.match(uncoded, /Common words in them:.*delivery/);
  assert.equal((liveDef.def.research?.analysisPlan?.textFrames ?? []).length, 0, "a preview saves nothing");
  ok("a code frame is previewed on the data before it is saved: a line that cannot be read is named; the preview gives the base, what was coded, the variables it will make, and the answers it missed with their common words");

  await page.click('[data-testid="ax-tf-save"]');
  await page.waitForSelector('[data-testid="ax-tf-frame"][data-kind="codes"]');
  assert.match(await text('[data-testid="ax-tf-msg"]'), /Added the text frame on Q11 \(2 codes\): variables WHY_…/);
  assert.equal(liveDef.def.research.analysisPlan.textFrames[0].variable, "TEXT");
  const before = Number(/(\d+) \(\d+%\) given a code/.exec(await text('[data-testid="ax-tf-frame"] [data-testid="ax-tf-coverage"]'))[1]);
  /* the answers it missed said “delivery”: add a code for it and more are coded */
  await page.click('[data-testid="ax-tf-edit"]');
  await page.fill('[data-testid="ax-tf-lines"]', "PRICE | Price | expensive, value | MONEY\nSERVICE | Service | service, support\nDELIVERY | Delivery | deliver*");
  await page.click('[data-testid="ax-tf-save"]');
  await page.waitForFunction(() => /Updated the text frame/.test(document.querySelector('[data-testid="ax-tf-msg"]')?.textContent ?? ""));
  await page.waitForSelector('[data-testid="ax-tf-count"][data-name="WHY_DELIVERY"]');
  const after = Number(/(\d+) \(\d+%\) given a code/.exec(await text('[data-testid="ax-tf-frame"] [data-testid="ax-tf-coverage"]'))[1]);
  assert.ok(after > before, `${before} → ${after}`);
  ok(`saving puts the frame on the plan through the plan's own action; adding a code for what the uncoded answers said raises the coded answers from ${before} to ${after}`);

  /* the new variables are ordinary variables: offered in the picker's list and usable in a crosstab */
  const vars = await page.evaluate(async (id) => (await (await fetch(`/api/surveys/${id}/analytics/variables`)).json()).variables.map((v) => v.name), SURVEY);
  assert.ok(vars.includes("WHY_PRICE") && vars.includes("WHY_CODES"));
  const xt = mkAnalysis("Price mentions by gender", { kind: "crosstab", variables: ["WHY_PRICE", "GENDER"], extra: { rows: ["WHY_PRICE"], columns: ["GENDER"], measure: "pct_col", options: { significance: true } } });
  await axTab(page, "analysis");
  await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" }); await page.waitForSelector('[data-testid="ax-workspace"]'); await axTab(page, "analysis");
  await page.click(`[data-testid="ax-rail-item"][data-id="${xt.id}"]`);
  await page.waitForFunction((n) => (document.querySelector('[data-testid="ax-result"] .ax-result-title')?.textContent ?? "") === n, xt.name);
  await page.click('[data-testid="ax-result"] .ax-tab:has-text("Tables")');
  const t = await text('[data-testid="ax-result"]');
  assert.match(t, /Mentioned/); assert.match(t, /Not mentioned/); assert.ok(!/not in this survey/.test(t), t.slice(0, 300));
  ok("the frame's variables are in the variable list and a crosstab of “mentions price” by gender computes like any other");

  /* a list frame on the same question, then removing a frame */
  await axTab(page, "text"); await page.waitForSelector('[data-testid="ax-tf-frame"]');
  await page.click('[data-testid="ax-tf-new"]');
  await page.selectOption('[data-testid="ax-tf-kind"]', "number");
  await page.fill('[data-testid="ax-tf-name"]', "N");
  await page.click('[data-testid="ax-tf-preview"]');
  await page.waitForSelector('[data-testid="ax-tf-preview-report"] [data-testid="ax-tf-coverage"]');
  assert.match(await text('[data-testid="ax-tf-preview-report"] [data-testid="ax-tf-coverage"]'), /0 \(0%\) read as a number/, "the comments hold no numbers, and the preview says so before anything is saved");
  await page.click('[data-testid="ax-tf-editor"] .btn.ghost');
  confirmAnswer = true;
  await page.click('[data-testid="ax-tf-remove"]');
  await page.waitForSelector('[data-testid="ax-tf-empty"]');
  assert.ok(dialogs.some((d) => /Remove the text frame on TEXT\? Its variables \(WHY_…\) disappear/.test(d)));
  assert.deepEqual(liveDef.def.research.analysisPlan.textFrames, []);
  ok("a number frame previewed on comments that hold no numbers says 0 were read; removing a frame asks first, names the variables that go, and takes it off the plan");
}
if (process.env.ASK_ONLY === "text") { await warm(); await textChecks(); console.log(`\n${passed} checks passed`); await browser.close(); process.exit(0); }
if (process.env.ASK_ONLY === "agent") { await warm(); await agentChecks(); console.log(`\n${passed} checks passed`); await browser.close(); process.exit(0); }
await warm();
const live = () => store.analyses.filter((a) => !a.deleted_at);

/* ------------------------------------------------------------------ 1 */
console.log("\n§1 A REQUEST BECOMES A PROPOSAL — nothing is saved yet");
await openAsk();
const before = live().length;
await ask("Create cross-tabs of satisfaction by age and gender");
let it = await items();
assert.equal(it.length, 2, JSON.stringify(it));
assert.ok(it.every((i) => i.status === "proposed" && i.op === "add_crosstab" && /Proposed — not applied/.test(i.text)));
assert.ok(it.some((i) => /Cross-tab Overall satisfaction by Age/.test(i.text)) && it.some((i) => /by Gender/.test(i.text)), it.map((i) => i.text).join(" | "));
assert.ok(it.every((i) => /with column percentages and significance letters/.test(i.text)), "each item says why and what it does");
assert.equal(live().length, before, "proposing wrote nothing");
assert.equal(store.lastApplyOps, undefined);
ok("two cross-tabs are proposed with their reasons, labelled 'not applied', and nothing is saved");

/* ------------------------------------------------------------------ 2 */
console.log("\n§2 APPLY → DONE → UNDO");
await page.click('[data-testid="ax-ask-apply"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="done"]').length === 2);
assert.equal(live().length, before + 2);
const made = live().slice(before);
assert.ok(made.every((a) => a.kind === "crosstab" && a.definition.options.requested === "Create cross-tabs of satisfaction by age and gender" && a.definition.rows[0] === "SAT"), "saved as real crosstabs, with the request that made them");
assert.equal(store.analysisVersions.filter((v) => made.some((a) => a.id === v.analysis_id)).length, 2, "each has its first version");
assert.match(await text('[data-testid="ax-ask-msg"]'), /2 applied/);
ok("applying saves exactly the two analyses and the screen says Done");
await page.click('[data-testid="ax-ask-undo"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="proposed"]').length === 2);
assert.equal(live().length, before, "undo took back exactly what was added");
assert.ok(made.every((a) => a.deleted_at));
assert.equal(await count('[data-testid="ax-ask-undo"]'), 0, "an undone batch cannot be undone again");
ok("Undo removes them again and the items return to 'Proposed'");

/* ------------------------------------------------------------------ 3 */
console.log("\n§3 A REPEAT IS BLOCKED, NOT SAVED TWICE");
await page.click('[data-testid="ax-ask-apply"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="done"]').length === 2);
await ask("Create cross-tabs of satisfaction by gender");
it = await items();
assert.equal(it.length, 1);
assert.match(it[0].text, /Cannot be applied: You already have “Overall satisfaction by Gender”/);
assert.equal(await page.$eval('[data-testid="ax-ask-check"]', (c) => c.disabled), true);
assert.equal(await page.$eval('[data-testid="ax-ask-check"]', (c) => c.checked), false, "a blocked item is not shown ticked");
assert.equal(await page.$eval('[data-testid="ax-ask-apply"]', (b) => b.disabled), true, "nothing to apply");
ok("a cross-tab you already have is shown as blocked with the reason and cannot be applied");
const catchAll = live().length;
// the workspace shows what was applied without a reload
await axTab(page, "analysis");
await page.waitForSelector('[data-testid="ax-rail"]');
await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="ax-rail-item"]')].some((e) => /Overall satisfaction by Age/.test(e.textContent)));
ok("the Analysis rail lists what was applied, with no reload");
await axTab(page, "ask");

/* ------------------------------------------------------------------ 3b */
console.log("\n§3b A PROPOSAL THAT WENT STALE — the server's answer wins");
await ask("Create a cross-tab of satisfaction by region");
assert.equal((await items()).length, 1);
const tabs0 = live().length;
// meanwhile, somebody else saves exactly that analysis
mkAnalysis("Satisfaction by region (colleague)", { kind: "crosstab", variables: [], extra: { rows: ["SAT"], columns: ["REGION"], measure: "pct_col" } });
await page.click('[data-testid="ax-ask-apply"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="blocked"]').length === 1);
assert.match((await items())[0].text, /Blocked.*already have “Satisfaction by region \(colleague\)”/);
assert.equal(live().length, tabs0 + 1, "only the colleague's analysis exists — nothing was saved twice");
assert.match(await text('[data-testid="ax-ask-msg"]'), /0 applied, 1 not applied/);
assert.equal(await count('[data-testid="ax-ask-undo"]'), 0, "nothing was done, so there is nothing to undo");
ok("applying a proposal that went stale shows Blocked with the server's reason — not Done — and saves nothing");
store.analyses.pop();

/* ------------------------------------------------------------------ 4 */
console.log("\n§4 REMOVE REDUNDANT ANALYSES");
const rep1 = mkAnalysis("Satisfaction again", { variables: ["SAT"] });             // repeats Overall satisfaction (which the report uses)
const chi = mkAnalysis("Satisfaction gap by gender", { kind: "test", variables: ["SAT", "GENDER"], extra: { options: { test: "auto" } } });   // the cross-tab above already reports it
await ask("Remove redundant analyses");
it = await items();
assert.equal(it.length, 2, JSON.stringify(it));
assert.ok(it.every((i) => i.op === "remove_analysis" && i.status === "proposed"));
assert.ok(it.some((i) => /Remove “Satisfaction again”/.test(i.text) && /Kept: “Overall satisfaction”/.test(i.text)));
assert.ok(it.some((i) => /Remove “Satisfaction gap by gender”/.test(i.text) && /already reports this chi-square test/.test(i.text)));
await page.click('[data-testid="ax-ask-apply"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="done"]').length === 2);
assert.ok(rep1.deleted_at && chi.deleted_at, "both removed");
assert.ok(!sat.deleted_at, "the one the report uses, and that the repeat duplicates, is kept");
ok("repeats and a test a cross-tab already carries are removed; the researcher's own analysis is kept");
await page.click('[data-testid="ax-ask-undo"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="proposed"]').length === 2);
assert.ok(!rep1.deleted_at && !chi.deleted_at, "undo restores them");
ok("Undo restores what was removed");
// the one a report uses cannot be removed even when it is the repeat
store.reports[0].definition.blocks.push({ id: "b-dup", type: "chart", title: "Dup", analysisId: rep1.id, chart: { type: "bar_vertical", options: {} } });
await ask("remove duplicate analyses");
it = await items();
assert.ok(it.some((i) => /Cannot be applied: It is used by “Quarterly report”/.test(i.text)), it.map((i) => i.text).join(" | "));
store.reports[0].definition.blocks.pop(); rep1.deleted_at = now(); chi.deleted_at = now();
ok("an analysis a report uses is blocked from removal, with the report named");

/* ------------------------------------------------------------------ 5 */
console.log("\n§5 BEST CHART FOR EACH QUESTION");
await ask("Choose the best chart for each question");
it = await items();
assert.equal(it.length, 1, `only the misfit is proposed: ${JSON.stringify(it)}`);
assert.match(it[0].text, /show “Brands considered” as bar horizontal \(now pie\)/);
assert.match(it[0].text, /implies the answers add up to 100%, but people could choose several/);
const alts = await page.$$eval('[data-testid="ax-ask-alt"] option', (os) => os.map((o) => o.value).filter(Boolean));
assert.ok(alts.length >= 1 && !alts.includes("pie") && !alts.includes("bar_horizontal"), alts.join(","));
ok("a pie on a multiple-choice question becomes horizontal bars, with the reason; the satisfaction chart that already suits is left alone");
await page.selectOption('[data-testid="ax-ask-alt"]', alts[0]);
assert.match((await items())[0].text, new RegExp(`as ${alts[0].replace(/_/g, " ")}`));
await page.click('[data-testid="ax-ask-apply"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="done"]').length === 1);
const blockType = () => store.reports[0].definition.blocks.find((b) => b.id === "b-brands").chart.type;
assert.equal(blockType(), alts[0], "the swapped chart is the one saved");
assert.equal(store.reports[0].definition.blocks.find((b) => b.id === "b-sat").chart.type, "bar_vertical", "the other chart is untouched");
ok("the person's swap for another valid chart is what is applied");
await page.click('[data-testid="ax-ask-undo"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="proposed"]').length === 1);
assert.equal(blockType(), "pie");
ok("Undo puts the original chart back");
await ask("Choose the best chart for each question");
await page.click('[data-testid="ax-ask-apply"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="ax-ask-item"][data-status="done"]').length === 1);
assert.equal(blockType(), "bar_horizontal");
await ask("Choose the best chart for each question");
assert.match(await text('[data-testid="ax-ask-note"]'), /Every chart in your reports already suits its question/);
assert.equal((await items()).length, 0);
ok("asked again, everything already suits — it says so instead of proposing churn");

/* ------------------------------------------------------------------ 6 */
console.log("\n§6 WHAT IS NOT UNDERSTOOD IS SAID");
await ask("Create a cross-tab of loyalty by gender");
assert.equal((await items()).length, 0);
assert.match(await text('[data-testid="ax-ask-unread"]'), /could not find a question on the left of “by”/);
await ask("Remove redundant analyses and then do my taxes");
assert.match(await text('[data-testid="ax-ask-unread"]'), /do my taxes.*I do not know how to do that here/);
await ask("brands by gender");
assert.match(await text('[data-testid="ax-ask-unread"]'), /could mean.*Brands aware of.*Brands considered|could mean.*Brands considered.*Brands aware of/);
assert.equal((await items()).length, 0);
const nBefore = live().length;
ok("an unknown question, an unsupported ask and an ambiguous name are each reported — nothing is guessed or saved");
assert.equal(live().length, nBefore);

/* ------------------------------------------------------------------ 7 */
console.log("\n§7 REPORTS GO THROUGH THE BUILDER'S REVIEW");
const reportsBefore = store.reports.length;
await ask("Prepare a management summary");
it = await items();
assert.equal(it.length, 1); assert.equal(it[0].op, "build_report");
assert.equal(await count('[data-testid="ax-ask-check"]'), 0, "a report has no tick-box: it is reviewed, not applied");
await page.click('[data-testid="ax-ask-builder"]');
await page.waitForSelector('[data-testid="ax-builder"]');
assert.equal(await page.$eval('[data-testid="ax-builder-audience"]', (s) => s.value), "executive");
assert.match(await page.$eval('[data-testid="ax-builder-objective"]', (t) => t.value), /management summary/i);
assert.equal(await page.$eval('[data-testid="ax-builder-story"]', (c) => c.checked), false, "a management summary is not animated unless asked");
assert.equal(store.reports.length, reportsBefore, "opening the builder creates nothing");
await page.click('[data-testid="ax-builder-draft"]');
await page.waitForSelector('[data-testid="ax-builder-review"]');
assert.ok((await count('[data-testid="ax-builder-included"]')) >= 1);
await page.click('[data-testid="ax-builder-create"]');
await page.waitForFunction((n) => true, null);
await page.waitForSelector('[data-testid="ax-ask-msg"]');
assert.equal(store.reports.length, reportsBefore + 1);
assert.match(await text('[data-testid="ax-ask-msg"]'), /Report created/);
ok("a management summary opens the report builder pre-filled for an executive audience; the review comes before creation");
await ask("Make an animated video report of the key findings");
assert.match(await text('[data-testid="ax-ask-note"]'), /Video files \(MP4\) cannot be generated here/);
await page.click('[data-testid="ax-ask-builder"]');
await page.waitForSelector('[data-testid="ax-builder"]');
assert.equal(await page.$eval('[data-testid="ax-builder-story"]', (c) => c.checked), true);
await page.click('button:has-text("Cancel")');
ok("an animated report asks for the story, and says plainly that video files are not produced");

/* ------------------------------------------------------------------ 8 */
console.log("\n§8 HISTORY");
await openAsk();
await page.waitForSelector('[data-testid="ax-ask-history"]');
await page.click('[data-testid="ax-ask-history"] summary');
const hist = await page.$$eval('[data-testid="ax-ask-history-item"]', (es) => es.map((e) => e.textContent.replace(/\s+/g, " ")));
assert.ok(hist.some((h) => /Choose the best chart for each question.*1 applied/.test(h)), hist.join(" | "));
assert.ok(hist.some((h) => /Remove redundant analyses.*2 applied/.test(h)));
ok("what was applied is listed after a reload, with how many items landed");
assert.ok(store.audit.filter((a) => a === "analytics.intelligent_applied").length >= 5);

/* A-2: a project whose AI switch is off says so, beside the rules' own proposal, which still stands */
store.aiOff = true;
await ask("Create cross-tabs of satisfaction by age and gender");
const off = page.locator('[data-testid="ax-ask-model"]');
assert.equal(await off.getAttribute("data-status"), "ai_off");
assert.match(await off.textContent(), /AI is off for this project.*Internal mode.*nothing is sent to a language model/);
assert.ok(await page.locator('[data-testid="ax-ask-review"]').isVisible(), "the proposal from the engine's rules is still there");
store.aiOff = false;
ok("a project with AI switched off says so on the Ask tab, and the engine's proposal still stands");

await agentChecks();
await modelChecks();
await reproChecks();
await textChecks();

console.log(`\n${passed} checks passed`);
await browser.close();
