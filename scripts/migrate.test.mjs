/**
 * scripts/migrate.mjs — the plan it computes, and (with a Postgres to hand) what it does to a database.
 *
 *   node scripts/migrate.test.mjs                      the pure part (run by `pnpm audit:code`)
 *   MIGRATE_TEST_DB=1 PGHOST=… PGUSER=… node scripts/migrate.test.mjs
 *                                                      also the database part: it creates and drops databases named
 *                                                      migrate_test_*, so point it at a throw-away server only
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { plan, connectionEnv, listMigrations } from "./migrate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
let checks = 0;
const ok = (name, fn) => { fn(); checks++; console.log(`  ok  ${name}`); };

const F = (n, c = "c" + n) => ({ number: n, file: `${n}_x.sql`, checksum: c });

ok("a database with no ledger: everything is pending, in order", () => {
  const p = plan([F("0001"), F("0002")], []);
  assert.deepEqual(p.pending.map((f) => f.number), ["0001", "0002"]);
  assert.equal(p.applied.length, 0);
});
ok("a row with no checksum is applied by hand; a back-filled row is inferred; a checksum is recorded", () => {
  const p = plan([F("0001"), F("0002"), F("0003"), F("0004")], [{ migration: "0001", backfilled: true }, { migration: "0002" }, { migration: "0003", checksum: "c0003" }]);
  assert.deepEqual(p.applied.map((f) => f.how), ["inferred", "by hand", "recorded"]);
  assert.deepEqual(p.pending.map((f) => f.number), ["0004"]);
  assert.equal(p.changed.length, 0);
});
ok("a hole in the middle is pending (a file applied without its mark, or never applied)", () => {
  const p = plan([F("0001"), F("0002"), F("0003")], [{ migration: "0001" }, { migration: "0003" }]);
  assert.deepEqual(p.pending.map((f) => f.number), ["0002"]);
});
ok("a file edited after it ran is reported as changed, and is not pending", () => {
  const p = plan([F("0001", "new")], [{ migration: "0001", checksum: "old" }]);
  assert.deepEqual(p.changed.map((f) => f.number), ["0001"]);
  assert.equal(p.pending.length, 0);
});
ok("a mark with no file is unknown (the checkout is behind the database)", () => {
  assert.deepEqual(plan([F("0001")], [{ migration: "0001" }, { migration: "0007" }]).unknown, ["0007"]);
});
ok("a ledger from before 0134 has no rows for 0001–0090: they are inferred, never run again", () => {
  const p = plan([F("0001"), F("0090"), F("0091"), F("0124"), F("0134")], [{ migration: "0091" }], { beforeChecksums: true });
  assert.deepEqual(p.applied.map((f) => `${f.number} ${f.how}`), ["0001 inferred", "0090 inferred", "0091 by hand"]);
  assert.deepEqual(p.pending.map((f) => f.number), ["0124", "0134"]);
});
ok("--to holds back what comes after it", () => {
  const p = plan([F("0001"), F("0002"), F("0003")], [], { to: "0002" });
  assert.deepEqual([p.pending.map((f) => f.number), p.held.map((f) => f.number)], [["0001", "0002"], ["0003"]]);
});
ok("DATABASE_URL becomes psql's environment; the password is not in the label", () => {
  const c = connectionEnv({ DATABASE_URL: "postgres://u%40x:p%2Fw@db.example.test:6543/app?sslmode=require" });
  assert.deepEqual(c.env, { PGHOST: "db.example.test", PGDATABASE: "app", PGPORT: "6543", PGUSER: "u@x", PGPASSWORD: "p/w", PGSSLMODE: "require" });
  assert.equal(c.label, "db.example.test:6543/app");
  assert.throws(() => connectionEnv({ DATABASE_URL: "https://example.test" }), /not a postgres/);
  assert.equal(connectionEnv({}).label, null);
});
ok("the repository's files: numbered from 0001 with no gap, each with a checksum", () => {
  const files = listMigrations();
  files.forEach((f, i) => assert.equal(Number(f.number), i + 1));
  assert.ok(files.every((f) => /^[0-9a-f]{64}$/.test(f.checksum)));
});

if (process.env.MIGRATE_TEST_DB === "1") {
  const psql = (db, args) => spawnSync(process.env.PSQL || "psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, ...args], { encoding: "utf8" });
  const sql = (db, q) => { const r = psql(db, ["-At", "-c", q]); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const migrate = (db, args) => {
    const env = { ...process.env, PGDATABASE: db }; delete env.DATABASE_URL;
    const r = spawnSync(process.execPath, [join(HERE, "migrate.mjs"), ...args], { encoding: "utf8", env });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const SHIM = `
    create extension if not exists pgcrypto;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, created_at timestamptz default now());
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create or replace function auth.role() returns text language sql stable as $$ select current_setting('request.jwt.claim.role', true) $$;
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
    end $$;`;
  const A = "migrate_test_chain", B = "migrate_test_small";
  const fresh = (db) => { sql("postgres", `drop database if exists ${db}`); sql("postgres", `create database ${db}`); };
  const tmp = mkdtempSync(join(tmpdir(), "migrate-test-"));
  try {
    fresh(A); sql(A, SHIM);
    const last = listMigrations().at(-1).number;

    ok("database: the chain up to 0133 applies to an empty database, one transaction a file", () => {
      const r = migrate(A, ["apply", "--yes", "--to", "0133"]);
      assert.equal(r.code, 0, r.out.slice(-1500));
      assert.equal(sql(A, "select count(*) from public.schema_marks"), "43");   // 0091–0133: the marks the files write themselves
    });
    ok("database: production's state on 2026-12-30 — 0124 applied, its mark missing — reads as two pending files", () => {
      sql(A, "delete from public.schema_marks where migration = '0124'");
      const r = migrate(A, ["status", "--require-current"]);
      assert.equal(r.code, 1);
      assert.match(r.out, /pending\s+\d+\s+— .*0124_live_room_captions\.sql, 0134_migration_ledger\.sql/);
      assert.match(r.out, /NOT CURRENT/);
    });
    ok("database: without --yes nothing is applied", () => {
      const r = migrate(A, ["apply"]);
      assert.equal(r.code, 0);
      assert.match(r.out, /Run again with --yes/);
      assert.equal(sql(A, "select count(*) from public.schema_marks where migration = '0124'"), "0");
    });
    ok("database: apply runs both, records their checksums, and 0134 records 0001–0090 as inferred", () => {
      const r = migrate(A, ["apply", "--yes"]);
      assert.equal(r.code, 0, r.out.slice(-1500));
      assert.equal(sql(A, "select string_agg(migration, ',' order by migration) from public.schema_marks where checksum is not null and applied_by = 'migrate.mjs'"), [...new Set(["0124", "0134", ...listMigrations().filter((f) => f.number > "0134").map((f) => f.number)])].join(","));
      assert.equal(sql(A, "select count(*) || ' ' || min(migration) || ' ' || max(migration) from public.schema_marks where backfilled"), "90 0001 0090");
      assert.equal(sql(A, "select count(*) from public.schema_marks"), String(Number(last)));
      assert.equal(migrate(A, ["status", "--require-current"]).code, 0);
    });
    ok("database: a second apply does nothing", () => {
      const r = migrate(A, ["apply", "--yes"]);
      assert.equal(r.code, 0);
      assert.match(r.out, /nothing to apply/);
    });
    ok("database: a file edited after it was applied is reported, and --require-current fails", () => {
      sql(A, "update public.schema_marks set checksum = repeat('0', 64) where migration = '0134'");
      const r = migrate(A, ["status", "--require-current"]);
      assert.equal(r.code, 1);
      assert.match(r.out, /CHANGED\s+1\s+— edited after it was applied: 0134_migration_ledger\.sql/);
      sql(A, "update public.schema_marks set checksum = null where migration = '0134'");
    });
    ok("database: a mark this checkout has no file for stops apply", () => {
      sql(A, "insert into public.schema_marks (migration, note) values ('9999', 'from a newer checkout')");
      const r = migrate(A, ["apply", "--yes"]);
      assert.equal(r.code, 1);
      assert.match(r.out, /UNKNOWN\s+1/);
      assert.match(r.out, /refusing to apply/);
      sql(A, "delete from public.schema_marks where migration = '9999'");
    });
    ok("database: a failing file is rolled back whole, the ones before it stay, and nothing after it runs", () => {
      fresh(B);
      writeFileSync(join(tmp, "0001_first.sql"), "create table public.first_one (id int);");
      writeFileSync(join(tmp, "0002_breaks.sql"), "create table public.half_made (id int);\nselect 1 / 0;");
      writeFileSync(join(tmp, "0003_never.sql"), "create table public.never_made (id int);");
      const r = migrate(B, ["apply", "--yes", "--dir", tmp]);
      assert.equal(r.code, 1);
      assert.match(r.out, /stopped at 0002/);
      assert.equal(sql(B, "select concat_ws(',', to_regclass('public.first_one'), to_regclass('public.half_made'), to_regclass('public.never_made'))"), "first_one");
    });
    ok("database: the password never reaches the output", () => {
      const env = { ...process.env, DATABASE_URL: `postgres://${process.env.PGUSER ?? "postgres"}:not-the-real-one@${process.env.PGHOST ?? "localhost"}:${process.env.PGPORT ?? "5432"}/${A}` };
      const r = spawnSync(process.execPath, [join(HERE, "migrate.mjs"), "status"], { encoding: "utf8", env });
      assert.ok(!(r.stdout + r.stderr).includes("not-the-real-one"));
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    for (const db of [A, B]) psql("postgres", ["-c", `drop database if exists ${db}`]);
  }
} else console.log("  --  database part skipped (set MIGRATE_TEST_DB=1 with a throw-away Postgres)");

console.log(`migrate.test: ${checks} checks pass`);
