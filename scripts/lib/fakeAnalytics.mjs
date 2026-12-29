/**
 * A SMALL IN-PROCESS ANALYTICS BACKEND for browser suites that need the Analytics workspace over a definition and
 * responses of their own (the full one in analytics-test.mjs is tied to the synthetic fixture). It serves the
 * workspace's routes with the REAL engine — dataset → runAnalysis → chart recommendations — and keeps what is
 * saved in memory. It proves the screens drive the engine; it does not exercise the SQL.
 */
import { buildCatalogue, buildDataset, runAnalysis, recommendCharts } from "../../packages/analytics/dist/index.js";
import { variableMetadata } from "../../packages/analytics/dist/dataset.js";

export function makeFakeAnalytics({ def, rows, survey, title = "Interactive study" }) {
  const store = { analyses: [], charts: [], segments: [], themes: [], reports: [], shares: [], analysisVersions: [], reportVersions: [] };
  const uid = () => crypto.randomUUID();
  const now = () => new Date().toISOString();
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const compute = (definition) => {
    const ds = buildDataset(def, rows, { spec: definition.dataset ?? { environment: "LIVE", dataset: "all" }, weighting: definition.weighting ?? null });
    const result = runAnalysis(definition, ds);
    return { ...result, recommendations: recommendCharts(result) };
  };
  async function api(route) {
    const req = route.request();
    const url = new URL(req.url());
    const m = req.method();
    const body = m === "POST" || m === "PUT" || m === "PATCH" ? JSON.parse(req.postData() || "{}") : {};
    const [head, itemId, action] = url.pathname.replace(`/api/surveys/${survey}/analytics`, "").replace(/^\//, "").split("/").filter(Boolean);
    if (head === "catalogue" && m === "GET") {
      const analyses = store.analyses.filter((x) => !x.deleted_at).map((x) => ({ id: x.id, name: x.name, kind: x.kind, version: x.version ?? 1, updated_at: x.updated_at, folder: null, definition: x.definition }));
      const catalogue = buildCatalogue({ def, dictionary: variableMetadata(def).filter((v) => !v.hidden), analyses, charts: [], planItems: [], hypotheses: [], findings: [], outputs: [], qualThemes: [], discoveries: [] });
      return json(route, { catalogue, plan: { plan: null, items: [], hypotheses: [], run: null, overview: {} } });
    }
    if (head === "report-templates") return json(route, { templates: [], available: true });
    if (head === "variables") return json(route, { variables: variableMetadata(def).filter((v) => !v.hidden), counts: { LIVE: rows.length, TEST: 0 }, surveyVersion: "1.0", revision: 1 });
    if (head === "home") return json(route, { analyses: store.analyses.filter((a) => !a.deleted_at), charts: store.charts, reports: [], shares: [] });
    if (head === "run") { try { return json(route, { result: compute(body.definition) }); } catch (e) { return json(route, { error: e.message }, 500); } }
    if (action === "versions") return json(route, { versions: [] });
    if (action === "access") return json(route, { events: [] });
    if (!store[head]) return json(route, { error: "Unknown analytics endpoint." }, 404);
    if (m === "GET" && !itemId) return json(route, { items: store[head].filter((x) => !x.deleted_at) });
    if (m === "GET") return json(route, { item: store[head].find((x) => x.id === itemId) });
    if (m === "POST") {
      const row = { id: uid(), survey_id: survey, created_at: now(), updated_at: now() };
      if (head === "analyses") Object.assign(row, { name: body.name, kind: body.definition.kind, definition: { ...body.definition, name: body.name }, version: 1 });
      else if (head === "charts") Object.assign(row, { analysis_id: body.analysisId, name: body.name, spec: body.spec, theme_id: null, style_version: 1 });
      else Object.assign(row, body);
      store[head].push(row);
      return json(route, { item: row }, 201);
    }
    if (m === "PUT") { const row = store[head].find((x) => x.id === itemId); Object.assign(row, body, { updated_at: now() }); return json(route, { item: row }); }
    if (m === "DELETE") { const row = store[head].find((x) => x.id === itemId); if (row) row.deleted_at = now(); return json(route, { ok: true }); }
    return json(route, { error: "unhandled" }, 500);
  }
  /** wire a Playwright page: a signed-in user, one survey, and this backend behind its analytics routes */
  async function attach(page) {
    const user = { userId: "u1", userCode: "U-0001", name: "Ana Lyst", email: "ana@example.com", platformRole: "user", isPlatformAdmin: false, sessionId: "s1", unread: 0, policies: { heartbeatSeconds: 600 } };
    await page.route("**/api/auth/me", (r) => json(r, user));
    await page.route("**/api/auth/heartbeat**", (r) => json(r, { ok: true }));
    await page.route("**/api/surveys", (r) => json(r, { surveys: [{ id: survey, code: "INT", title, status: "live", myRole: "owner", roleSource: "owner", updated_at: now(), version: "1.0" }] }));
    await page.route(`**/api/surveys/${survey}/analytics/**`, api);
    await page.route(`**/api/surveys/${survey}/analytics`, api);
  }
  return { store, api, attach, compute };
}
