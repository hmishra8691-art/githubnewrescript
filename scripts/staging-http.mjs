#!/usr/bin/env node
/*
 * STAGING HTTP SUITE — the routes, as a signed-in person reaches them, against a real database.
 *
 * Everything else in this repository that tests a route does it with the engine and a memory
 * database, or in a browser with the backend replaced. This is the other half: a Studio that is
 * running against the STAGING Supabase project, called over HTTP with real sessions, so that the
 * guard, the SQL functions, row level security and the audit trail are the real ones.
 *
 * It seeds what it needs through the product's own routes and nothing else:
 *   - seven accounts by POST /api/auth/signup (each gets its own workspace, as any signup does):
 *       admin · owner · editor · reviewer · viewer · tester · outsider
 *     The first account ever made on a database becomes its platform administrator (migration
 *     0008), and an administrator is let into every project. So `admin` is signed up first and
 *     takes no part in the checks; the six that do are ordinary accounts.
 *   - credits for the two surveys, by the administrator (POST /api/admin/billing/credit). A new
 *     wallet is empty, and an empty wallet runs nothing billable, a free TEST migration included.
 *   - a survey in the owner's workspace (POST /api/surveys, strict), shared with the middle four
 *     in the role of the same name (POST …/share); the outsider gets nothing and has a survey of
 *     their own
 *   - 60 TEST responses by the data-migration route (POST …/import-data, preview then commit).
 *     They are generated here from a fixed seed, land in the TEST dataset, and are labelled as
 *     migrated by the route itself. They are test data on a test database, nothing else.
 *
 * Then it checks:
 *   1. no session            → 401
 *   2. tenant isolation      → another workspace's project is "Unknown project" (404) on every route, both ways
 *   3. the role table        → each role is let through or refused (403) exactly as @rescript/access says
 *   4. no escalation         → an editor cannot grant project admin
 *   5. revision conflicts    → a draft save and a plan edit based on an old revision are refused (409), and the newer work is kept
 *   6. the data routes       → text frames, the analysis agent, the reproducible export, on the stored responses
 *   7. idempotence           → the same migration batch cannot be stored twice
 *   8. the audit trail       → the project's activity has the events the steps above should have written
 *
 * SAFETY. It refuses to run unless apps/studio/.env.local points SUPABASE_URL at the staging
 * project (ref below) and the Studio it calls is on localhost. It reads that one line of the env
 * file and no other. Test passwords are generated on first run and kept in
 * scripts/.staging-http.state.json (git-ignored); they are never printed.
 *
 * RUN (Studio already running against staging on :3000):
 *   node scripts/staging-http.mjs                 everything
 *   STG_ONLY=tenant,roles node scripts/staging-http.mjs
 *   STG_JSON=1 …                                  also write scripts/.staging-http.result.json
 * Exit code 0 when every check passed, 1 otherwise, 2 when it refused to start.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const STAGING_REF = "oxbvqkiyadipknccsopn";
const HERE = dirname(fileURLToPath(import.meta.url));
const STATE = join(HERE, ".staging-http.state.json");
const BASE = (process.env.STAGING_STUDIO_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const TEST = { environment: "TEST", dataset: "all" };

/* ------------------------------------------------------------------ what is seeded */

export const ROLES = ["admin", "owner", "editor", "reviewer", "viewer", "tester", "outsider"];
/** the accounts the checks are about; none of them may be a platform administrator */
export const ORDINARY = ROLES.filter((r) => r !== "admin");
/** the project role each seeded account is given on the owner's survey */
export const SHARED_AS = { editor: "editor", reviewer: "reviewer", viewer: "viewer", tester: "test_user" };

export function surveyDefinition() {
  return {
    meta: { id: "pending", code: "PENDING", title: "Staging suite", version: "1.0" },
    questions: [
      { id: "q_gender", code: "Q1", variableName: "GENDER", type: "single_select", text: "Are you…", options: [{ code: 1, label: "Male" }, { code: 2, label: "Female" }] },
      { id: "q_age", code: "Q2", variableName: "AGE", type: "numeric", text: "How old are you?" },
      { id: "q_region", code: "Q3", variableName: "REGION", type: "single_select", text: "Where do you live?", options: [{ code: 1, label: "North" }, { code: 2, label: "South" }, { code: 3, label: "East" }] },
      { id: "q_sat", code: "Q4", variableName: "SAT", type: "single_select", text: "Overall, how satisfied are you?", options: [1, 2, 3, 4, 5].map((c) => ({ code: c, label: ["Very dissatisfied", "Dissatisfied", "Neither", "Satisfied", "Very satisfied"][c - 1] })) },
      { id: "q_nps", code: "Q5", variableName: "NPS", type: "nps", text: "How likely are you to recommend us?", settings: { minValue: 0, maxValue: 10 } },
      { id: "q_why", code: "Q6", variableName: "WHY", type: "open_text", text: "Why do you say that?" },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["q_gender", "q_age", "q_region", "q_sat", "q_nps", "q_why"] }],
  };
}

function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const SAID_GOOD = ["great service and friendly staff", "good value for the price", "fast delivery", "easy to use"];
const SAID_BAD = ["too expensive", "slow delivery", "support never answered", "the app is confusing"];

/** 60 respondents from a fixed seed, as the CSV another platform would export: one column per variable, coded. */
export function responsesCsv(n = 60) {
  const r = mulberry(20261203);
  const lines = ["RESPID,GENDER,AGE,REGION,SAT,NPS,WHY"];
  for (let i = 0; i < n; i++) {
    const gender = r() < 0.5 ? 1 : 2, age = 18 + Math.floor(r() * 55), region = 1 + Math.floor(r() * 3);
    const sat = Math.max(1, Math.min(5, Math.round((gender === 2 ? 3.8 : 3.0) + (r() - 0.5) * 3)));
    const nps = Math.max(0, Math.min(10, Math.round(sat * 2 + (r() - 0.5) * 3)));
    const why = (sat >= 4 ? SAID_GOOD : sat <= 2 ? SAID_BAD : [...SAID_GOOD, ...SAID_BAD])[Math.floor(r() * (sat === 3 ? 8 : 4))];
    lines.push([`STG${String(i + 1).padStart(3, "0")}`, gender, age, region, sat, nps, `"${why}"`].join(","));
  }
  return lines.join("\n") + "\n";
}

export const textFrame = () => ({
  id: "tf_why", variable: "WHY", name: "WHY_THEME", kind: "codes",
  codes: [
    { code: "price", label: "Price or value", any: ["expensive", "price", "value"] },
    { code: "delivery", label: "Delivery", any: ["delivery"] },
    { code: "service", label: "Service and support", any: ["service", "support", "staff"] },
    { code: "ease", label: "Ease of use", any: ["easy", "confusing", "app"] },
  ],
});

export const reproDefinition = () => ({ name: "Satisfaction by gender", kind: "crosstab", dataset: TEST, variables: [], rows: ["SAT"], columns: ["GENDER"] });

/**
 * The role table this suite holds the routes to. `true` = let through, `false` = 403.
 * Written out here rather than computed from @rescript/access on purpose: if the package's table
 * changes, this fails and somebody has to decide whether that was meant.
 */
export const PROBES = [
  { key: "read the draft", cap: "project.read", allow: ["owner", "editor", "reviewer", "viewer", "tester"] },
  { key: "list collaborators", cap: "project.read_members", allow: ["owner", "editor", "reviewer", "viewer", "tester"] },
  { key: "read activity", cap: "project.read_activity", allow: ["owner", "editor", "reviewer"] },
  { key: "read text frames", cap: "analytics.read", allow: ["owner", "editor", "reviewer", "viewer"] },
  { key: "run the analysis agent", cap: "analytics.read", allow: ["owner", "editor", "reviewer", "viewer"] },
  { key: "reproducible export", cap: "analytics.export + responses.export", allow: ["owner", "editor", "reviewer"] },
  { key: "share the project", cap: "project.share", allow: ["owner", "editor"] },
  { key: "migrate responses in", cap: "responses.manage", allow: ["owner", "editor"] },
  { key: "change a collaborator", cap: "project.manage_members", allow: ["owner"] },
  { key: "take the edit lock", cap: "lock.acquire", allow: ["owner", "editor"] },
  { key: "edit the analysis plan", cap: "survey.edit", allow: ["owner", "editor"] },
];

/* ------------------------------------------------------------------ http */

class Session {
  constructor(role) { this.role = role; this.cookie = ""; }
  async call(method, path, { json, form, raw } = {}) {
    const headers = { accept: "application/json", "user-agent": `rescript-staging-suite/${this.role}` };
    if (this.cookie) headers.cookie = this.cookie;
    let body;
    if (json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(json); }
    if (form) body = form;
    const res = await fetch(BASE + path, { method, headers, body, redirect: "manual" });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) { const [pair] = c.split(";"); if (pair.startsWith("rescript_session=")) this.cookie = pair.endsWith("=") ? "" : pair; }
    if (raw) return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, data, text: data ? "" : text.slice(0, 200), headers: res.headers };
  }
  /** what the browser does every minute: without it a session is stale after its idle limit, however busy it is */
  async beat() { if (this.cookie) await this.call("POST", "/api/auth/heartbeat", { json: {} }).catch(() => {}); }
  get(p) { return this.call("GET", p); }
  post(p, json) { return this.call("POST", p, { json }); }
  put(p, json) { return this.call("PUT", p, { json }); }
  patch(p, json) { return this.call("PATCH", p, { json }); }
}

/* ------------------------------------------------------------------ results */

const results = [];
let group = "";
const only = (process.env.STG_ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wants = (g) => !only.length || only.includes(g);
function check(name, ok, detail = "") {
  results.push({ group, name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 300) });
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n         ${String(detail).slice(0, 300)}`}`);
  return !!ok;
}
const say = (r) => `HTTP ${r.status} ${r.data ? JSON.stringify(r.data).slice(0, 220) : r.text ?? ""}`;
function section(g, title) { group = g; console.log(`\n${title}`); }

/* ------------------------------------------------------------------ guard rails */

function refuse(why) { console.error(`\nNot started: ${why}\n`); process.exit(2); }

function assertStaging() {
  const host = new URL(BASE).hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) refuse(`this suite only calls a Studio on localhost (got ${host}).`);
  const envFile = join(HERE, "..", "apps", "studio", ".env.local");
  if (!existsSync(envFile)) refuse("apps/studio/.env.local does not exist, so there is no way to tell which database that Studio uses.");
  const line = readFileSync(envFile, "utf8").split(/\r?\n/).find((l) => /^\s*SUPABASE_URL\s*=/.test(l)) ?? "";
  if (!line.includes(STAGING_REF)) refuse(`SUPABASE_URL in apps/studio/.env.local is not the staging project (${STAGING_REF}). This suite creates accounts and data; it does not run against anything else.`);
}

/* ------------------------------------------------------------------ seed */

function loadState() { try { return JSON.parse(readFileSync(STATE, "utf8")); } catch { return { accounts: {} }; } }
function saveState(s) { writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 }); }

async function isAdmin(s) { const me = await s.get("/api/auth/me"); return me.data?.isPlatformAdmin === true; }

async function account(state, role) {
  const s = new Session(role);
  let acc = state.accounts[role];
  if (acc) {
    const r = await s.post("/api/auth/login", { identifier: acc.email, password: acc.password, force: true });
    if (r.status === 200 && s.cookie) return { s, acc, created: false, isAdmin: await isAdmin(s) };
    if (r.status !== 401) throw new Error(`${role}: sign-in answered ${say(r)}`);
    /* 401: the account in the state file is not in this database (a fresh staging project) — make it again */
    acc = null;
  }
  const tag = randomBytes(4).toString("hex");
  acc = { email: `stg-${role}-${tag}@staging.rescript.test`, password: randomBytes(18).toString("base64url"), name: `Staging ${role[0].toUpperCase()}${role.slice(1)}` };
  const r = await s.post("/api/auth/signup", { name: acc.name, email: acc.email, password: acc.password, confirmPassword: acc.password, organization: `Staging suite (${role})`, jobTitle: "Test account" });
  if (r.status !== 200 || !r.data?.ok) throw new Error(`${role}: signup answered ${say(r)}`);
  if (!s.cookie) {
    const l = await s.post("/api/auth/login", { identifier: acc.email, password: acc.password, force: true });
    if (l.status !== 200 || !s.cookie) throw new Error(`${role}: signed up, but sign-in answered ${say(l)}`);
  }
  acc.userCode = r.data.user?.userCode ?? r.data.user?.user_code ?? null;
  state.accounts[role] = acc; saveState(state);
  return { s, acc, created: true, isAdmin: await isAdmin(s) };
}

async function createSurvey(s, label) {
  const code = `STG_${label}_${Date.now().toString(36).toUpperCase()}`;
  const r = await s.post("/api/surveys", { title: `Staging suite — ${label}`, code, strict: true, definition: surveyDefinition() });
  const id = r.data?.id ?? r.data?.survey?.id ?? r.data?.surveyId;
  if (r.status >= 300 || !id) throw new Error(`creating a survey answered ${say(r)}`);
  return { id, code };
}

function csvForm(extra = {}) {
  const f = new FormData();
  f.set("file", new Blob([responsesCsv()], { type: "text/csv" }), "staging-suite.csv");
  f.set("environment", "TEST");
  for (const [k, v] of Object.entries(extra)) f.set(k, String(v));
  return f;
}

/* ------------------------------------------------------------------ the run */

async function main() {
  assertStaging();
  console.log(`Staging HTTP suite → ${BASE}`);
  const state = loadState();
  const S = {}, A = {};

  section("seed", "Seed: accounts");
  /* a state file from before `admin` existed: whichever stored account turns out to be the administrator becomes `admin`, and its role is signed up afresh */
  const order = !state.accounts.admin && Object.keys(state.accounts).length ? [...ORDINARY, "admin"] : ROLES;
  for (const role of order) {
    try {
      let a = await account(state, role);
      if (role !== "admin" && a.isAdmin && !state.accounts.admin) {
        state.accounts.admin = a.acc; delete state.accounts[role]; saveState(state);
        S.admin = a.s; A.admin = a.acc;
        check(`the stored ${role} account is this database's platform administrator; kept as admin`, true);
        a = await account(state, role);
      }
      if (role === "admin" && S.admin) continue;
      S[role] = a.s; A[role] = a.acc;
      if (role === "admin") check("admin: is the platform administrator", a.isAdmin, "the admin account is not a platform administrator. Only the first account ever created on a database is one, and this database already had accounts before the suite's. Reset staging, or delete scripts/.staging-http.state.json only if the database was reset.");
      else check(`${role}: ${a.created ? "signed up" : "signed in"}, an ordinary account`, !a.isAdmin, "this account is a platform administrator, which is let into every project; the checks would mean nothing");
    } catch (e) { check(`${role}: account`, false, e.message); }
  }
  if (ROLES.some((r) => !S[r]) || results.some((r) => !r.ok)) return finish("Accounts could not all be prepared; the rest needs every one of them.");
  const keep = setInterval(() => { for (const r of ROLES) void S[r].beat(); }, 45_000); keep.unref?.();

  section("seed", "Seed: surveys, sharing, responses");
  let mine, theirs;
  try { mine = await createSurvey(S.owner, "OWNER"); check(`owner's survey created (${mine.code})`, true); } catch (e) { check("owner's survey created", false, e.message); }
  try { theirs = await createSurvey(S.outsider, "OUTSIDER"); check(`outsider's survey created (${theirs.code})`, true); } catch (e) { check("outsider's survey created", false, e.message); }
  if (!mine || !theirs) return finish("Both surveys are needed for the rest.");
  const P = `/api/surveys/${mine.id}`;

  for (const [who, role] of Object.entries(SHARED_AS)) {
    const r = await S.owner.post(`${P}/share`, { identifier: A[who].email, role });
    check(`shared with ${who} as ${role}`, r.status === 200 && r.data?.kind === "granted", say(r));
  }

  let stored = 0, batch = "";
  {
    const pre = await S.owner.call("POST", `${P}/import-data`, { form: csvForm() });
    const okPre = check("migration preview maps the file (60 rows, writes nothing)", pre.status === 200 && pre.data?.rows === 60 && (pre.data?.plan?.columns?.length ?? 0) >= 6, say(pre));
    if (okPre) {
      batch = pre.data.batch;
      const empty = await S.owner.call("POST", `${P}/import-data`, { form: csvForm({ commit: "1", batch, expectedRows: 60 }) });
      check("with an empty wallet nothing is stored (402)", empty.status === 402, say(empty));
      const notAdmin = await S.owner.post("/api/admin/billing/credit", { surveyId: mine.id, amount: 25, reason: "staging suite" });
      check("the owner cannot give their own project credits (403)", notAdmin.status === 403, say(notAdmin));
      const credit = await S.admin.post("/api/admin/billing/credit", { surveyId: mine.id, amount: 25, reason: "staging suite", note: "test credits for scripts/staging-http.mjs" });
      if (check("the administrator gives the owner's project 25 test credits", credit.status === 200 && credit.data?.ok === true, say(credit))) {
        const c = await S.owner.call("POST", `${P}/import-data`, { form: csvForm({ commit: "1", batch, expectedRows: 60 }) });
        if (check("60 TEST responses stored", c.status === 200 && c.data?.ok && Number(c.data.stored) === 60, say(c))) stored = 60;
      }
    }
  }
  state.last = { at: new Date().toISOString(), surveyId: mine.id, surveyCode: mine.code, outsiderSurveyId: theirs.id, batch }; saveState(state);

  /* ---------------------------------------------------------------- 1 */
  if (wants("anon")) {
    section("anon", "1. No session");
    const anon = new Session("anon");
    for (const [name, r] of [
      ["GET /api/surveys", await anon.get("/api/surveys")],
      ["GET draft", await anon.get(`${P}/draft`)],
      ["POST analytics/investigate", await anon.post(`${P}/analytics/investigate`, { outcome: "SAT", dataset: TEST })],
      ["POST share", await anon.post(`${P}/share`, { identifier: A.outsider.email, role: "viewer" })],
    ]) check(`${name} → 401`, r.status === 401, say(r));
  }

  /* ---------------------------------------------------------------- 2 */
  if (wants("tenant")) {
    section("tenant", "2. Tenant isolation");
    const o = S.outsider;
    const probes = [
      ["GET survey", () => o.get(P)],
      ["GET draft", () => o.get(`${P}/draft`)],
      ["GET members", () => o.get(`${P}/members`)],
      ["GET activity", () => o.get(`${P}/activity`)],
      ["GET responses", () => o.get(`${P}/responses?test=1`)],
      ["GET analytics/text-frames", () => o.get(`${P}/analytics/text-frames?environment=TEST`)],
      ["POST analytics/investigate", () => o.post(`${P}/analytics/investigate`, { outcome: "SAT", dataset: TEST })],
      ["POST analytics/reproduce", () => o.post(`${P}/analytics/reproduce`, { definition: reproDefinition() })],
      ["POST share (to themselves)", () => o.post(`${P}/share`, { identifier: A.outsider.email, role: "editor" })],
      ["POST lock acquire", () => o.post(`${P}/lock`, { action: "acquire" })],
      ["PUT analytics/plan", () => o.put(`${P}/analytics/plan`, { actions: [{ op: "set_text_frame", frame: textFrame() }] })],
      ["POST import-data", () => o.call("POST", `${P}/import-data`, { form: csvForm() })],
    ];
    for (const [name, run] of probes) { const r = await run(); check(`outsider ${name} → 404, and no project detail in the answer`, r.status === 404 && !JSON.stringify(r.data ?? r.text).includes(mine.code), say(r)); }
    const back = await S.owner.get(`/api/surveys/${theirs.id}/draft`);
    check("and the other way: the owner cannot read the outsider's survey", back.status === 404, say(back));
    const listO = await o.get("/api/surveys"), listMine = await S.owner.get("/api/surveys");
    const ids = (r) => JSON.stringify(r.data ?? "");
    check("the outsider's project list does not contain the owner's survey", listO.status === 200 && !ids(listO).includes(mine.id) && ids(listO).includes(theirs.id), say(listO));
    check("the owner's project list does not contain the outsider's survey", listMine.status === 200 && !ids(listMine).includes(theirs.id) && ids(listMine).includes(mine.id), say(listMine));
    const viewerList = await S.viewer.get("/api/surveys");
    check("a collaborator from another workspace sees the shared survey in their list", viewerList.status === 200 && ids(viewerList).includes(mine.id), say(viewerList));
  }

  /* ---------------------------------------------------------------- 3 */
  if (wants("roles")) {
    section("roles", "3. The role table");
    const run = {
      "read the draft": (s) => s.get(`${P}/draft`),
      "list collaborators": (s) => s.get(`${P}/members`),
      "read activity": (s) => s.get(`${P}/activity?limit=5`),
      "read text frames": (s) => s.get(`${P}/analytics/text-frames?environment=TEST`),
      "run the analysis agent": (s) => s.post(`${P}/analytics/investigate`, { outcome: "SAT", dataset: TEST, maxSteps: 3 }),
      "reproducible export": (s) => s.call("POST", `${P}/analytics/reproduce`, { json: { definition: reproDefinition() }, raw: true }),
      /* the three below are sent WITHOUT what the route needs after its gate, so a role that is let through is answered 400 and nothing is written */
      "share the project": (s) => s.post(`${P}/share`, {}),
      "migrate responses in": (s) => s.call("POST", `${P}/import-data`, { form: new FormData() }),
      "change a collaborator": (s) => s.patch(`${P}/members`, {}),
      "edit the analysis plan": (s) => s.put(`${P}/analytics/plan`, { actions: [] }),
    };
    for (const p of PROBES) {
      if (p.key === "take the edit lock") continue; // section 5 takes it for real; refusals are checked there
      for (const role of ["owner", "editor", "reviewer", "viewer", "tester"]) {
        const r = await run[p.key](S[role]);
        const allowed = p.allow.includes(role);
        /* "edit the analysis plan" needs the edit lock as well as the right: a permitted role without the lock is answered 409 (lock_not_held), a role without the right 403 */
        const ok = allowed ? ![401, 403, 404].includes(r.status) : r.status === 403;
        check(`${role.padEnd(8)} ${allowed ? "may   " : "may not"} ${p.key} (${p.cap})`, ok, r.bytes ? `HTTP ${r.status}` : say(r));
      }
    }
    for (const role of ["reviewer", "viewer", "tester"]) { const r = await S[role].post(`${P}/lock`, { action: "acquire" }); check(`${role.padEnd(8)} may not take the edit lock (lock.acquire)`, r.status === 403, say(r)); }
  }

  /* ---------------------------------------------------------------- 4 */
  if (wants("escalation")) {
    section("escalation", "4. Nobody grants what they do not hold");
    const up = await S.editor.post(`${P}/share`, { identifier: A.viewer.email, role: "project_admin" });
    check("an editor cannot grant project admin", up.status === 403 && up.data?.code === "insufficient_role", say(up));
    const own = await S.editor.post(`${P}/share`, { identifier: A.viewer.email, role: "owner" });
    check("owner is never granted by sharing", own.status === 400 || own.status === 403, say(own));
    const change = await S.editor.post(`${P}/share`, { identifier: A.viewer.email, role: "editor" });
    check("an editor cannot change somebody's existing access", change.status === 403, say(change));
    const m = await S.owner.get(`${P}/members`);
    const row = (m.data?.members ?? []).find((x) => x.email === A.viewer.email);
    check("after all three, the viewer is still a viewer", m.status === 200 && row?.role === "viewer", `role ${JSON.stringify(row?.role)} (HTTP ${m.status})`);
  }

  /* ---------------------------------------------------------------- 5 */
  let planSaved = false;
  if (wants("revision")) {
    section("revision", "5. Revision conflicts");
    const lock = await S.owner.post(`${P}/lock`, { action: "acquire" });
    check("the owner takes the edit lock", lock.status === 200, say(lock));
    const second = await S.editor.post(`${P}/lock`, { action: "acquire" });
    check("the editor is told it is held (409), not refused for the right (403)", second.status === 409, say(second));

    const d0 = await S.owner.get(`${P}/draft`), sv = await S.owner.get(P);
    const rev0 = d0.data?.revision;
    const def = d0.data?.draft_definition ?? sv.data?.version?.definition;
    if (check("the draft answers with a revision and there is a definition to edit", d0.status === 200 && typeof rev0 === "number" && !!def, say(d0))) {
      const edit = (title) => ({ ...def, questions: def.questions.map((q) => (q.id === "q_age" ? { ...q, text: title } : q)) });
      const first = await S.owner.put(`${P}/draft`, { definition: edit("What is your age?"), baseRevision: rev0, baseVersionId: d0.data.current_version_id ?? null });
      const rev1 = first.data?.revision;
      check("a save based on the current revision lands and moves the revision", first.status === 200 && typeof rev1 === "number" && rev1 !== rev0, say(first));
      const stale = await S.owner.put(`${P}/draft`, { definition: edit("STALE — must not be stored"), baseRevision: rev0, baseVersionId: d0.data.current_version_id ?? null });
      check("a save based on the old revision is refused (409)", stale.status === 409, say(stale));
      const d1 = await S.owner.get(`${P}/draft`);
      const ageText = d1.data?.draft_definition?.questions?.find((q) => q.id === "q_age")?.text;
      check("and the newer work is what is stored", ageText === "What is your age?" && d1.data?.revision === rev1, `age text ${JSON.stringify(ageText)}, revision ${d1.data?.revision}`);

      const stalePlan = await S.owner.put(`${P}/analytics/plan`, { actions: [{ op: "set_text_frame", frame: textFrame() }], baseRevision: rev0 });
      check("a plan edit based on the old revision is refused (409, conflict)", stalePlan.status === 409 && stalePlan.data?.conflict === true, say(stalePlan));
      const plan = await S.owner.put(`${P}/analytics/plan`, { actions: [{ op: "set_text_frame", frame: textFrame() }], baseRevision: rev1 });
      planSaved = check("the same edit on the current revision is saved", plan.status === 200 && plan.data?.ok !== false, say(plan));
      const noLock = await S.editor.put(`${P}/analytics/plan`, { actions: [{ op: "remove_text_frame", id: "tf_why" }] });
      check("an editor who does not hold the lock cannot edit the plan (409)", noLock.status === 409, say(noLock));
    }
    const rel = await S.owner.post(`${P}/lock`, { action: "release" });
    check("the lock is released", rel.status === 200, say(rel));
  }

  /* ---------------------------------------------------------------- 6 */
  if (wants("data")) {
    section("data", "6. The data routes, on the stored responses");
    if (!stored) check("60 responses are there to analyse", false, "the migration did not store them (see Seed), so the checks below would say nothing");
    else {
      const tf = await S.reviewer.get(`${P}/analytics/text-frames?environment=TEST`);
      check("text frames: 60 cases, and WHY is offered as an open-ended variable", tf.status === 200 && tf.data?.n === 60 && (tf.data?.textVariables ?? []).some((v) => v.name === "WHY"), say(tf));
      if (planSaved) {
        const rep = tf.data?.reports?.[0];
        check("the saved frame comes back with its report on the data", (tf.data?.frames ?? []).some((f) => f.id === "tf_why") && !!rep, JSON.stringify(tf.data?.reports ?? null).slice(0, 220));
      }
      const pv = await S.viewer.post(`${P}/analytics/text-frames/preview`, { dataset: TEST, frame: textFrame() });
      check("frame preview computes on 60 cases without saving", pv.status === 200 && pv.data?.n === 60 && !!pv.data?.report, say(pv));
      const bad = await S.viewer.post(`${P}/analytics/text-frames/preview`, { dataset: TEST, frame: { id: "x", variable: "WHY", kind: "nonsense" } });
      check("a frame that cannot be read is refused (422)", bad.status === 422, say(bad));

      const inv = await S.viewer.post(`${P}/analytics/investigate`, { outcome: "SAT", dataset: TEST });
      const steps = inv.data?.investigation?.steps ?? [];
      check("the analysis agent investigates SAT and reports its steps", inv.status === 200 && steps.length >= 2, say(inv));
      const none = await S.viewer.post(`${P}/analytics/investigate`, { dataset: TEST });
      check("with no question and no outcome it is refused (400)", none.status === 400, say(none));

      const zip = await S.reviewer.call("POST", `${P}/analytics/reproduce`, { json: { definition: reproDefinition() }, raw: true });
      const isZip = zip.bytes?.[0] === 0x50 && zip.bytes?.[1] === 0x4b;
      let meta = null; try { meta = JSON.parse(decodeURIComponent(zip.headers.get("x-rescript-repro") ?? "")); } catch { /* none */ }
      check("the reproducible export is a zip of the 60 cases", zip.status === 200 && isZip && meta?.rows === 60, `HTTP ${zip.status}, zip ${isZip}, meta ${JSON.stringify(meta)}`);
      const v = await S.viewer.call("POST", `${P}/analytics/reproduce`, { json: { definition: reproDefinition() }, raw: true });
      check("a viewer, who cannot export responses, does not get it", v.status === 403, `HTTP ${v.status}`);
    }
  }

  /* ---------------------------------------------------------------- 7 */
  if (wants("idempotence")) {
    section("idempotence", "7. The same batch twice");
    if (!batch || !stored) check("a stored batch to replay", false, "the migration did not store a batch (see Seed)");
    else {
      const again = await S.owner.call("POST", `${P}/import-data`, { form: csvForm({ commit: "1", batch, expectedRows: 60 }) });
      check("the second commit of the same batch is refused (409 batch_exists)", again.status === 409 && again.data?.code === "batch_exists", say(again));
      const wrong = await S.owner.call("POST", `${P}/import-data`, { form: csvForm({ commit: "1", batch: `${batch}x`, expectedRows: 59 }) });
      check("a commit whose row count is not the preview's is refused", wrong.status >= 400 && wrong.status < 500, say(wrong));
      const tf = await S.owner.get(`${P}/analytics/text-frames?environment=TEST`);
      check("and there are still exactly 60 responses", tf.status === 200 && tf.data?.n === 60, say(tf));
    }
  }

  /* ---------------------------------------------------------------- 8 */
  if (wants("audit")) {
    section("audit", "8. The audit trail");
    await new Promise((r) => setTimeout(r, 1500)); // two of the events are written without being awaited by their route
    const act = await S.owner.get(`${P}/activity?limit=200`);
    const flat = JSON.stringify(act.data?.events ?? []);
    const want = [["project.created", true], ["project.shared", true], ["responses.imported", stored > 0], ["survey.modified", planSaved], ["responses.exported", stored > 0 && wants("data")]];
    if (check("the owner can read the project's activity", act.status === 200 && Array.isArray(act.data?.events), say(act))) {
      for (const [action, expected] of want) if (expected) check(`activity has ${action}`, flat.includes(action), `actions present: ${[...new Set((act.data.events ?? []).map((e) => e.action))].join(", ")}`);
      check("no event in it belongs to the outsider's survey", !flat.includes(theirs.id), "");
    }
  }

  return finish();
}

function finish(stopped) {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `, ${failed.length} FAILED:` : "."}`);
  for (const f of failed) console.log(`  - [${f.group}] ${f.name}`);
  if (stopped) console.log(`\nStopped early: ${stopped}`);
  if (process.env.STG_JSON) writeFileSync(join(HERE, ".staging-http.result.json"), JSON.stringify({ at: new Date().toISOString(), base: BASE, stopped: stopped ?? null, results }, null, 2));
  process.exit(failed.length || stopped ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(`\nThe suite itself failed: ${e?.stack ?? e}`); process.exit(1); });
