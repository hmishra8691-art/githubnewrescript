/**
 * MIGRATIONS: WHAT A DATABASE IS MISSING, AND ONE COMMAND TO APPLY IT (platform audit 2026-12-30, gap 3).
 *
 * Until now a migration reached a database by pasting its file into a SQL editor. Nothing listed what had run, a
 * file could run without leaving its row (production had 0124's table and no 0124 mark), and a missed file was
 * found when a feature failed. This reads the ledger (`schema_marks`, complete from 0001 after migration 0134)
 * and applies what is missing, in order, one file per transaction, recording the file's checksum.
 *
 *   node scripts/migrate.mjs status                  what is applied, pending, changed since it ran, or unknown
 *   node scripts/migrate.mjs status --require-current  the same; exit 1 unless nothing is pending or changed
 *   node scripts/migrate.mjs apply                   print the plan and stop
 *   node scripts/migrate.mjs apply --yes             apply every pending file, stopping at the first failure
 *   node scripts/migrate.mjs apply --yes --to 0134   … up to and including that number
 *   (--dir <folder> reads the files from another folder; the tests use it)
 *
 * THE DATABASE is named by DATABASE_URL (postgres://user:password@host:port/db) or by psql's own PGHOST / PGPORT /
 * PGUSER / PGPASSWORD / PGDATABASE. The password is handed to psql in its environment, never on a command line,
 * and is never printed. `psql` must be installed (macOS: `brew install libpq`; PSQL names another path).
 *
 * WHAT "PENDING" MEANS: no row in schema_marks. A file that was pasted by hand before it recorded itself (or whose
 * mark was lost) is therefore pending; every migration from 0002 on is written to be run twice (the pipeline runs
 * each twice), so applying it again is safe and leaves the row.
 * WHAT "CHANGED" MEANS: the row has a checksum and the file no longer matches it — someone edited a migration
 * after it ran. Nothing is re-applied; it is reported, and `--require-current` fails on it.
 * A row with no checksum was applied by hand (or inferred by 0134): it is "applied", and says which.
 *
 * It does not roll back, does not run a file out of order, and does not touch a database unless `--yes` is given.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const MIGRATIONS_DIR = join(REPO, "supabase/migrations");

/** the migration files of a directory, in order: { number, file, checksum } */
export function listMigrations(dir = MIGRATIONS_DIR) {
  return readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort().map((file) => ({
    number: file.slice(0, 4), file, checksum: createHash("sha256").update(readFileSync(join(dir, file))).digest("hex"),
  }));
}

/**
 * Compare the files with the ledger's rows ({ migration, checksum?, backfilled?, applied_by? }).
 * No rows at all is a new database: everything is pending.
 * `beforeChecksums` is a database that has schema_marks but not yet 0134: it holds no row for 0001–0090 because
 * marks began with 0091, so those are taken as applied — the inference 0134 itself then writes down. (Without
 * this, the first run against such a database would try 0001 again, which is the one file not written to re-run.)
 */
export const FIRST_MARKED = "0091";
export function plan(files, marks, { to = null, beforeChecksums = false } = {}) {
  const byNum = new Map((marks ?? []).map((m) => [String(m.migration), m]));
  const known = new Set(files.map((f) => f.number));
  const out = { applied: [], pending: [], changed: [], unknown: [], held: [] };
  for (const f of files) {
    const m = byNum.get(f.number);
    if (!m && beforeChecksums && f.number < FIRST_MARKED) { out.applied.push({ ...f, how: "inferred" }); continue; }
    if (!m) { (to && f.number > to ? out.held : out.pending).push(f); continue; }
    const how = m.backfilled ? "inferred" : m.checksum ? "recorded" : "by hand";
    out.applied.push({ ...f, how });
    if (m.checksum && m.checksum !== f.checksum) out.changed.push({ ...f, was: m.checksum });
  }
  for (const m of marks ?? []) if (!known.has(String(m.migration))) out.unknown.push(String(m.migration));
  out.unknown.sort();
  return out;
}

/** psql's environment for a DATABASE_URL — the password travels here, not in argv */
export function connectionEnv(env) {
  const raw = (env.DATABASE_URL ?? "").trim();
  if (!raw) return { env: {}, label: env.PGHOST ? `${env.PGHOST}${env.PGPORT ? ":" + env.PGPORT : ""}/${env.PGDATABASE ?? env.PGUSER ?? ""}` : null };
  let u;
  try { u = new URL(raw); } catch { throw new Error("DATABASE_URL is not a postgres:// address"); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error("DATABASE_URL is not a postgres:// address");
  const out = { PGHOST: decodeURIComponent(u.hostname), PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres" };
  if (u.port) out.PGPORT = u.port;
  if (u.username) out.PGUSER = decodeURIComponent(u.username);
  if (u.password) out.PGPASSWORD = decodeURIComponent(u.password);
  const ssl = u.searchParams.get("sslmode");
  if (ssl) out.PGSSLMODE = ssl;
  return { env: out, label: `${out.PGHOST}${out.PGPORT ? ":" + out.PGPORT : ""}/${out.PGDATABASE}` };
}

const sqlText = (s) => `'${String(s).replace(/'/g, "''")}'`;

function makePsql(env) {
  const conn = connectionEnv(env);
  if (!conn.label) throw new Error("no database named: set DATABASE_URL, or PGHOST / PGUSER / PGPASSWORD / PGDATABASE");
  const bin = env.PSQL || "psql";
  const childEnv = { ...env, ...conn.env, PGAPPNAME: "rescript-migrate" };
  delete childEnv.DATABASE_URL;
  const run = (args) => {
    const r = spawnSync(bin, ["-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { env: childEnv, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.error) throw new Error(r.error.code === "ENOENT" ? `psql was not found (${bin}). Install it (macOS: brew install libpq) or set PSQL to its path.` : String(r.error.message));
    return { ok: r.status === 0, out: r.stdout ?? "", err: (r.stderr ?? "").trim() };
  };
  return {
    label: conn.label,
    query(sql) { const r = run(["-At", "-F", "\t", "-c", sql]); if (!r.ok) throw new Error(r.err || "query failed"); return r.out.split("\n").filter(Boolean).map((l) => l.split("\t")); },
    file(path) { return run(["--single-transaction", "-f", path]); },
  };
}

/** the ledger's rows, or { ledger: false } when the table does not exist yet */
function readLedger(db) {
  if (db.query("select to_regclass('public.schema_marks') is not null")[0]?.[0] !== "t") return { ledger: false, full: false, marks: [] };
  const full = db.query("select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'schema_marks' and column_name in ('checksum', 'applied_by', 'backfilled')")[0][0] === "3";
  const rows = db.query(full ? "select migration, coalesce(checksum, ''), backfilled, coalesce(applied_by, '') from public.schema_marks order by 1" : "select migration, '', false, '' from public.schema_marks order by 1");
  return { ledger: true, full, marks: rows.map(([migration, checksum, backfilled, applied_by]) => ({ migration, checksum: checksum || null, backfilled: backfilled === "t", applied_by: applied_by || null })) };
}

const ranges = (nums) => {
  const out = []; let a = null, b = null;
  for (const n of nums.map(Number)) { if (b != null && n === b + 1) { b = n; continue; } if (a != null) out.push([a, b]); a = b = n; }
  if (a != null) out.push([a, b]);
  const p = (n) => String(n).padStart(4, "0");
  return out.map(([x, y]) => (x === y ? p(x) : `${p(x)}–${p(y)}`)).join(", ") || "none";
};

function printStatus(label, files, led, p) {
  console.log(`database  ${label}`);
  console.log(`ledger    ${!led.ledger ? "none yet (schema_marks arrives with 0091)" : led.full ? "schema_marks, with checksums" : "schema_marks, before 0134 (no checksums yet)"}`);
  console.log(`files     ${files.length} (0001–${files.at(-1)?.number ?? "0000"})`);
  const how = (h) => p.applied.filter((f) => f.how === h).map((f) => f.number);
  console.log(`applied   ${p.applied.length}  — recorded with a checksum: ${ranges(how("recorded"))}; by hand: ${ranges(how("by hand"))}; inferred (before marks began): ${ranges(how("inferred"))}`);
  console.log(`pending   ${p.pending.length}${!p.pending.length ? "" : "  — " + (p.pending.length > 8 ? ranges(p.pending.map((f) => f.number)) : p.pending.map((f) => f.file).join(", "))}`);
  if (p.held.length) console.log(`held back ${p.held.length}  — after --to: ${ranges(p.held.map((f) => f.number))}`);
  if (p.changed.length) console.log(`CHANGED   ${p.changed.length}  — edited after it was applied: ${p.changed.map((f) => f.file).join(", ")}`);
  if (p.unknown.length) console.log(`UNKNOWN   ${p.unknown.length}  — recorded in the database, no such file here: ${p.unknown.join(", ")} (is this checkout behind?)`);
}

async function main(argv, env) {
  const cmd = argv[0];
  const flag = (k) => argv.includes(`--${k}`);
  const toArg = argv.includes("--to") ? argv[argv.indexOf("--to") + 1] : null;
  if (!["status", "apply"].includes(cmd) || (toArg != null && !/^\d{4}$/.test(toArg))) {
    console.log("usage: node scripts/migrate.mjs status [--require-current] | apply [--yes] [--to NNNN]   (--dir <folder>)");
    return 2;
  }
  const dir = argv.includes("--dir") ? resolve(argv[argv.indexOf("--dir") + 1] ?? "") : MIGRATIONS_DIR;
  const files = listMigrations(dir);
  const db = makePsql(env);
  let led = readLedger(db);
  let p = plan(files, led.marks, { to: toArg, beforeChecksums: led.ledger && !led.full });
  printStatus(db.label, files, led, p);

  if (cmd === "status") {
    if (flag("require-current") && (p.pending.length || p.changed.length)) { console.log("NOT CURRENT"); return 1; }
    return 0;
  }

  if (p.unknown.length) { console.log("\nrefusing to apply: the database has migrations this checkout does not. Update the checkout first."); return 1; }
  if (!p.pending.length) { console.log("\nnothing to apply"); return 0; }
  if (!flag("yes")) { console.log(`\nwould apply ${p.pending.length} file(s) to ${db.label}, in this order. Run again with --yes to do it.`); return 0; }

  const by = (env.MIGRATE_BY ?? "").trim().slice(0, 80) || "migrate.mjs";
  const done = [];
  /** write checksum and applied_by for files applied in this run, once the ledger can hold them */
  const record = () => {
    led = readLedger(db);
    if (!led.full) return;
    const have = new Set(led.marks.map((m) => m.migration));
    for (const f of done.filter((x) => !x.recorded)) {
      if (have.has(f.number)) db.query(`update public.schema_marks set checksum = ${sqlText(f.checksum)}, applied_by = ${sqlText(by)}, backfilled = false where migration = ${sqlText(f.number)}`);
      else db.query(`insert into public.schema_marks (migration, note, checksum, applied_by) values (${sqlText(f.number)}, ${sqlText(f.file.slice(5, -4) + " (row written by migrate.mjs: the file does not record itself)")}, ${sqlText(f.checksum)}, ${sqlText(by)})`);
      f.recorded = true;
    }
  };
  for (const f of p.pending) {
    process.stdout.write(`applying  ${f.file} … `);
    const r = db.file(join(dir, f.file));
    if (!r.ok) {
      console.log("FAILED");
      console.log(r.err.split("\n").slice(0, 12).join("\n"));
      try { record(); } catch { /* the failure above is the one to report */ }
      console.log(`\nstopped at ${f.number}: its transaction was rolled back, so nothing of it remains. ${done.length} file(s) before it were applied and stay applied.`);
      return 1;
    }
    done.push({ ...f, recorded: false });
    console.log("ok");
    record();
  }
  led = readLedger(db);
  p = plan(files, led.marks, { to: toArg, beforeChecksums: led.ledger && !led.full });
  console.log("");
  printStatus(db.label, files, led, p);
  return p.pending.length || p.changed.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).then((code) => process.exit(code), (e) => { console.error(`migrate: ${e.message}`); process.exit(1); });
}
