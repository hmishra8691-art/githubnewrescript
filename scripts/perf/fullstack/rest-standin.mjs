/**
 * A SMALL STAND-IN FOR POSTGREST, FOR LOAD TESTS ON ONE MACHINE. NOT PostgREST.
 * It turns the REST calls supabase-js makes (select / insert / update / upsert / delete / rpc) into SQL against a real
 * Postgres, as the service role. It implements only the grammar the apps use; anything else answers 501 and is logged,
 * so a gap is seen, never guessed around.
 *   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=… SHIM_PORT=54321 SHIM_POOL=20 node shim.mjs
 */
import http from "node:http";
import pg from "pg";

const pool = new pg.Pool({ max: Number(process.env.SHIM_POOL ?? 20) });
pool.on("connect", (c) => { c.query(`select set_config('request.jwt.claim.role','service_role',false), set_config('request.jwt.claims','{"role":"service_role"}',false)`).catch(() => {}); });
pg.types.setTypeParser(114, (v) => v); pg.types.setTypeParser(3802, (v) => v);   // json / jsonb stay text

const stats = { requests: 0, errors: 0, unsupported: new Map(), byStatus: new Map(), maxWaiting: 0 };
const qi = (s) => { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw unsupported(`identifier ${s}`); return `"${s}"`; };
function unsupported(what) { const e = new Error(`shim: unsupported ${what}`); e.unsupported = what; return e; }

/** a column expression: col, col->a->>b, col::type */
function colExpr(raw) {
  let s = raw.trim(), cast = "";
  const c = s.match(/^(.*)::([a-z0-9_ ]+)$/i); if (c) { s = c[1]; cast = `::${c[2]}`; }
  const parts = s.split(/(->>|->)/);
  let out = qi(parts[0]);
  for (let i = 1; i < parts.length; i += 2) out += `${parts[i]}${/^\d+$/.test(parts[i + 1]) ? parts[i + 1] : `'${parts[i + 1].replace(/'/g, "''")}'`}`;
  return { sql: out + cast, name: parts.length > 1 ? parts[parts.length - 1] : parts[0] };
}
function splitTop(s) { const out = []; let d = 0, q = false, cur = ""; for (const ch of s) { if (ch === '"') q = !q; if (!q && ch === "(") d++; if (!q && ch === ")") d--; if (!q && d === 0 && ch === ",") { out.push(cur); cur = ""; } else cur += ch; } if (cur) out.push(cur); return out; }
const fkCache = new Map();
/** foreign keys between two tables, either way: [{ from, fromCols, to, toCols }] */
async function fksBetween(a, b) {
  const key = `${a}|${b}`; if (fkCache.has(key)) return fkCache.get(key);
  const r = await pool.query(`select cl.relname "from", cf.relname "to", (select array_agg(att.attname::text order by k.o) from unnest(c.conkey) with ordinality k(n, o) join pg_attribute att on att.attrelid = c.conrelid and att.attnum = k.n) "fromCols", (select array_agg(att.attname::text order by k.o) from unnest(c.confkey) with ordinality k(n, o) join pg_attribute att on att.attrelid = c.confrelid and att.attnum = k.n) "toCols" from pg_constraint c join pg_class cl on cl.oid = c.conrelid join pg_class cf on cf.oid = c.confrelid join pg_namespace n on n.oid = cl.relnamespace where c.contype = 'f' and n.nspname = 'public' and c.conparentid = 0 and ((cl.relname = $1 and cf.relname = $2) or (cl.relname = $2 and cf.relname = $1))`, [a, b]);
  fkCache.set(key, r.rows); return r.rows;
}
async function selectList(sel, table) {
  if (!sel || sel === "*") return "*";
  const out = [];
  for (let item of splitTop(sel)) {
    item = item.trim();
    if (item === "*") { out.push(`${qi(table)}.*`); continue; }
    const emb = item.match(/^(?:([A-Za-z_][A-Za-z0-9_]*):)?([A-Za-z_][A-Za-z0-9_]*)(![a-z]+)?\((.*)\)$/);
    if (emb) {
      const [, alias, rel, , inner] = emb;
      const fks = await fksBetween(table, rel);
      if (fks.length !== 1 || !table) throw unsupported(`embedded select ${item} (${fks.length} foreign keys)`);
      const fk = fks[0]; const cols = await selectList(inner, rel);
      if (fk.from === table) out.push(`(select row_to_json(_e) from (select ${cols} from public.${qi(rel)} where ${fk.toCols.map((c, i) => `${qi(rel)}.${qi(c)} = ${qi(table)}.${qi(fk.fromCols[i])}`).join(" and ")}) _e) as ${qi(alias ?? rel)}`);
      else out.push(`(select coalesce(json_agg(_e), '[]') from (select ${cols} from public.${qi(rel)} where ${fk.fromCols.map((c, i) => `${qi(rel)}.${qi(c)} = ${qi(table)}.${qi(fk.toCols[i])}`).join(" and ")}) _e) as ${qi(alias ?? rel)}`);
      continue;
    }
    const a = item.match(/^([A-Za-z_][A-Za-z0-9_]*):(?!:)(.+)$/);
    const e = colExpr(a ? a[2] : item);
    out.push(`${e.sql} as ${qi(a ? a[1] : e.name)}`);
  }
  return out.join(", ");
}
function listValues(v) { return splitTop(v.replace(/^\(|\)$/g, "")).map((x) => x.replace(/^"|"$/g, "")); }
function condition(col, expr, params) {
  let neg = false;
  if (expr.startsWith("not.")) { neg = true; expr = expr.slice(4); }
  const i = expr.indexOf("."); const op = i < 0 ? expr : expr.slice(0, i); const val = i < 0 ? "" : expr.slice(i + 1);
  const c = colExpr(col).sql; const p = (v) => { params.push(v); return `$${params.length}`; };
  const simple = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike" }[op];
  let sql;
  if (simple) sql = `${c} ${simple} ${p(op.endsWith("like") ? val.replace(/\*/g, "%") : val)}`;
  else if (op === "is") { if (!/^(null|true|false)$/.test(val)) throw unsupported(`is.${val}`); sql = `${c} is ${val}`; }
  else if (op === "in") { const vs = listValues(val); sql = vs.length ? `${c} in (${vs.map(p).join(",")})` : "false"; }
  else if (op === "cs") sql = `${c} @> ${p(val)}`;
  else if (op === "cd") sql = `${c} <@ ${p(val)}`;
  else throw unsupported(`filter ${op}`);
  return neg ? `not (${sql})` : sql;
}
function logic(body, joiner, params) {
  return "(" + splitTop(body.replace(/^\(|\)$/g, "")).map((t) => {
    t = t.trim();
    if (t.startsWith("and(")) return logic(t.slice(3), " and ", params);
    if (t.startsWith("or(")) return logic(t.slice(2), " or ", params);
    const i = t.indexOf("."); return condition(t.slice(0, i), t.slice(i + 1), params);
  }).join(joiner) + ")";
}
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
function whereOf(q, params) {
  const conds = [];
  for (const [k, v] of q) {
    if (RESERVED.has(k)) continue;
    if (k === "or") conds.push(logic(v, " or ", params)); else if (k === "and") conds.push(logic(v, " and ", params)); else conds.push(condition(k, v, params));
  }
  return conds.length ? ` where ${conds.join(" and ")}` : "";
}
function orderOf(q) {
  const o = q.get("order"); if (!o) return "";
  return " order by " + splitTop(o).map((t) => { const [c, ...m] = t.split("."); return `${colExpr(c).sql}${m.includes("desc") ? " desc" : ""}${m.includes("nullsfirst") ? " nulls first" : m.includes("nullslast") ? " nulls last" : ""}`; }).join(", ");
}

const fnCache = new Map();
async function fnInfo(name) {
  if (fnCache.has(name)) return fnCache.get(name);
  const r = await pool.query(`select p.proretset, t.typtype, format_type(p.prorettype, null) ret, p.proargnames, (select array_agg(format_type(u, null) order by o) from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality x(u, o)) argtypes, p.proargmodes from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype where n.nspname = 'public' and p.proname = $1`, [name]);
  const info = r.rows; fnCache.set(name, info); return info;
}

async function handle(req, body) {
  const u = new URL(req.url, "http://x"); const q = u.searchParams;
  const m = u.pathname.match(/^\/rest\/v1\/(rpc\/)?([A-Za-z0-9_]+)$/);
  if (!m) return { status: 404, json: { message: `shim: no route ${u.pathname}` } };
  const prefer = String(req.headers.prefer ?? ""); const wantObject = String(req.headers.accept ?? "").includes("vnd.pgrst.object");
  const params = [];
  const one = (rowsJson) => {
    const rows = JSON.parse(rowsJson);
    if (wantObject) { if (rows.length !== 1) return { status: 406, json: { code: "PGRST116", details: `The result contains ${rows.length} rows`, hint: null, message: "JSON object requested, multiple (or no) rows returned" } }; return { status: 200, text: JSON.stringify(rows[0]) }; }
    return { status: 200, text: rowsJson };
  };
  if (m[1]) {
    const args = body ? JSON.parse(body) : {};
    const cands = await fnInfo(m[2]);
    const keys = Object.keys(args);
    const f = cands.find((c) => keys.every((k) => (c.proargnames ?? []).includes(k))) ?? cands[0];
    if (!f) return { status: 404, json: { code: "PGRST202", message: `Could not find the function public.${m[2]}` } };
    const call = keys.map((k) => {
      const t = f.argtypes[(f.proargnames ?? []).indexOf(k)]; const v = args[k];
      if (v === null || v === undefined) { params.push(null); return `${qi(k)} => $${params.length}::${t}`; }
      if (t.endsWith("[]")) { params.push(JSON.stringify(v)); return `${qi(k)} => array(select json_array_elements_text($${params.length}::json))::${t}`; }
      params.push(t === "json" || t === "jsonb" ? JSON.stringify(v) : typeof v === "object" ? JSON.stringify(v) : String(v));
      return `${qi(k)} => $${params.length}::${t}`;
    }).join(", ");
    if (f.ret === "void") { await pool.query(`select public.${qi(m[2])}(${call})`, params); return { status: 204 }; }
    const sql = f.proretset || f.ret === "record" && (f.proargmodes ?? []).includes("t") ? `select coalesce(json_agg(_r), '[]')::text j from public.${qi(m[2])}(${call}) _r` : `select to_json(public.${qi(m[2])}(${call}))::text j`;
    const r = await pool.query(sql, params);
    const j = r.rows[0].j;
    if (j === null) return { status: 200, text: "null" };
    return f.proretset ? one(j) : { status: 200, text: j };
  }
  const t = `public.${qi(m[2])}`;
  const sel = await selectList(q.get("select"), m[2]);
  const selW = sel === "*" ? "*" : sel.split(`public.${qi(m[2])}`).join(`"_w"`).split(`${qi(m[2])}.`).join(`"_w".`);
  if (req.method === "GET" || req.method === "HEAD") {
    const where = whereOf(q, params);
    const lim = (q.get("limit") ? ` limit ${Number(q.get("limit"))}` : "") + (q.get("offset") ? ` offset ${Number(q.get("offset"))}` : "");
    let total = null;
    if (prefer.includes("count=exact")) total = (await pool.query(`select count(*)::int n from ${t}${where}`, params)).rows[0].n;
    if (req.method === "HEAD") return { status: 200, headers: { "content-range": `*/${total ?? "*"}` } };
    const r = await pool.query(`select coalesce(json_agg(_r), '[]')::text j from (select ${sel} from ${t}${where}${orderOf(q)}${lim}) _r`, params);
    const out = one(r.rows[0].j); if (total != null) out.headers = { "content-range": `0-0/${total}` }; return out;
  }
  const ret = prefer.includes("return=representation");
  const finish = (rowsJson, okStatus) => { const n = prefer.includes("count=exact") ? JSON.parse(rowsJson).length : null; const h = n == null ? undefined : { "content-range": `*/${n}` }; if (!ret) return { status: okStatus === 201 ? 201 : 204, headers: h }; const o = one(rowsJson); if (o.status === 200) o.status = okStatus; o.headers = h; return o; };
  if (req.method === "POST") {
    const parsed = JSON.parse(body || "{}"); const rows = Array.isArray(parsed) ? parsed : [parsed];
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    params.push(JSON.stringify(rows));
    let conflict = "";
    if (prefer.includes("resolution=")) {
      const target = q.get("on_conflict") ? `(${q.get("on_conflict").split(",").map((c) => qi(c.trim())).join(",")})` : "";
      conflict = prefer.includes("ignore-duplicates") ? ` on conflict ${target} do nothing` : ` on conflict ${target} do update set ${cols.map((c) => `${qi(c)} = excluded.${qi(c)}`).join(", ")}`;
    }
    const ins = cols.length ? `insert into ${t} (${cols.map(qi).join(",")}) select ${cols.map(qi).join(",")} from json_populate_recordset(null::${t}, $1::json)${conflict}` : `insert into ${t} default values`;
    const r = await pool.query(`with _w as (${ins} returning *) select coalesce(json_agg(_r), '[]')::text j from (select ${selW} from _w) _r`, cols.length ? params : []);
    return finish(r.rows[0].j, 201);
  }
  if (req.method === "PATCH") {
    const patch = JSON.parse(body || "{}"); const cols = Object.keys(patch);
    if (!cols.length) return { status: 204 };
    params.push(JSON.stringify(patch));
    const where = whereOf(q, params);
    const r = await pool.query(`with _w as (update ${t} set (${cols.map(qi).join(",")}) = (select ${cols.map(qi).join(",")} from json_populate_record(null::${t}, $1::json))${where} returning *) select coalesce(json_agg(_r), '[]')::text j from (select ${selW} from _w) _r`, params);
    return finish(r.rows[0].j, 200);
  }
  if (req.method === "DELETE") {
    const where = whereOf(q, params);
    const r = await pool.query(`with _w as (delete from ${t}${where} returning *) select coalesce(json_agg(_r), '[]')::text j from (select ${selW} from _w) _r`, params);
    return finish(r.rows[0].j, 200);
  }
  return { status: 405, json: { message: "shim: method" } };
}

http.createServer((req, res) => {
  if (req.url === "/__stats") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ requests: stats.requests, errors: stats.errors, maxWaiting: stats.maxWaiting, byStatus: Object.fromEntries(stats.byStatus), unsupported: Object.fromEntries(stats.unsupported) })); }
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", async () => {
    stats.requests++; stats.maxWaiting = Math.max(stats.maxWaiting, pool.waitingCount);
    let out;
    try { out = await handle(req, body); }
    catch (e) {
      stats.errors++;
      if (e.unsupported) { stats.unsupported.set(e.unsupported, (stats.unsupported.get(e.unsupported) ?? 0) + 1); out = { status: 501, json: { code: "SHIM", message: e.message } }; console.error(`[shim] 501 ${req.method} ${req.url.slice(0, 200)} — ${e.message}`); }
      else {
        const code = e.code ?? "XX000";
        const status = code === "23505" || code === "23503" ? 409 : code === "42501" ? 403 : code === "42P01" || code === "42883" ? 404 : /^(22|23|42|P0)/.test(code) ? 400 : 500;
        out = { status, json: { code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null } };
        if (process.env.SHIM_LOG_ERRORS) console.error(`[shim] ${status} ${code} ${req.method} ${req.url.slice(0, 160)} — ${e.message}`);
      }
    }
    stats.byStatus.set(out.status, (stats.byStatus.get(out.status) ?? 0) + 1);
    res.writeHead(out.status, { "content-type": "application/json; charset=utf-8", ...(out.headers ?? {}) });
    res.end(req.method === "HEAD" || out.status === 204 ? undefined : out.text ?? (out.json ? JSON.stringify(out.json) : ""));
  });
}).listen(Number(process.env.SHIM_PORT ?? 54321), "127.0.0.1", () => console.log(`[shim] listening on ${process.env.SHIM_PORT ?? 54321}, pool ${pool.options.max}`));
