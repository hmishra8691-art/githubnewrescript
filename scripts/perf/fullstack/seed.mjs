import pg from "pg"; import { createRequire } from "node:module"; import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url"; import { dirname, resolve } from "node:path";
const REPO = process.env.RESCRIPT_REPO ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const require = createRequire(REPO + "/");
const t = require("./packages/templates/dist/index.js");
const def = t.buildScaleSurvey(60);
const LIMIT = Number(process.env.QUOTA_LIMIT ?? 40);
def.quotas = [{ id: "qt_region", name: "Region", mode: "hard", onFull: { kind: "terminate" }, countStatus: ["complete"],
  cells: [1, 2, 3, 4, 5].map((c) => ({ id: `r${c}`, label: `Region ${c}`, limitType: "count", limit: c === 1 ? LIMIT : 1000000,
    when: { type: "rule", source: { kind: "question", ref: "q_region" }, operator: "eq", value: c } })) }];
const db = new pg.Client(); await db.connect();
await db.query("delete from public.customers where slug = 'loadco'");
const cust = (await db.query("insert into public.customers (slug, name) values ('loadco', 'Load test workspace') returning id")).rows[0].id;
const sv = (await db.query("insert into public.surveys (customer_id, code, title, status) values ($1, 'LOAD60', 'Load test survey', 'live') returning id", [cust])).rows[0].id;
const ver = (await db.query("insert into public.survey_versions (survey_id, version, definition) values ($1, '1.0', $2) returning id", [sv, JSON.stringify(def)])).rows[0].id;
await db.query("update public.surveys set current_version_id = $1 where id = $2", [ver, sv]);
for (const mode of ["live", "test"]) await db.query("insert into public.deployments (survey_id, version_id, client_slug, study_slug, mode, active) values ($1, $2, 'loadco', 'load60', $3, true)", [sv, ver, mode]);
writeFileSync("seed.json", JSON.stringify({ surveyId: sv, versionId: ver, limit: LIMIT }));
writeFileSync("def.json", JSON.stringify(def));
console.log("seeded", sv); await db.end();
