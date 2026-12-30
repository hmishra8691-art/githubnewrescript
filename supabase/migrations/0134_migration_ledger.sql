-- 0134 — THE MIGRATION LEDGER, COMPLETE (platform audit 2026-12-30, gap 3; roadmap phase 1).
--
-- WHY. `schema_marks` has one row per migration from 0091 on, written by the migration itself. Nothing recorded
-- 0001–0090, nothing recorded WHICH TEXT of a file ran, and files were pasted into the SQL editor by hand, so a
-- migration could be applied without its mark (production had 0124's table and no 0124 row on 2026-12-30) and
-- nobody could list what a database was missing without probing for tables.
--
-- WHAT THIS DOES
--   1. `schema_marks` gains three columns:
--        checksum     sha-256 of the file as it was applied — written by `scripts/migrate.mjs`, null for a file
--                     that was pasted by hand, so the two are told apart
--        applied_by   what applied it ("migrate.mjs", or whatever MIGRATE_BY names) — null when pasted by hand
--        backfilled   true for a row nobody observed being applied (see 2)
--   2. 0001–0090 are recorded as `backfilled`. THIS IS AN INFERENCE, NOT AN OBSERVATION: the chain only ever ran
--      in order, and a database that reaches 0134 has 0091's table, so the ninety before it ran. The date on these
--      rows is the date of this back-fill, and `backfilled = true` says so. Rows that already exist are left alone.
--
-- From here on `node scripts/migrate.mjs status` lists what a database is missing and `… apply` runs it, one file
-- per transaction, recording the checksum. `scripts/migration-audit.mjs` (M6) refuses a new migration that does
-- not record itself, so a file pasted by hand still leaves its row.
--
-- NOT CHANGED HERE, AND WHY: the audit proposed revoking EXECUTE on seven SECURITY DEFINER functions from the
-- `authenticated` role (current_customer_id, current_role, rescript_is_platform_admin, rescript_project_role,
-- rescript_is_workspace_admin, rescript_recruitment_project_customer, rescript_vendor_integration_customer). That
-- proposal was wrong: all seven are called by row-level policies written `to authenticated`, and a policy calls a
-- function with the privileges of the role that runs the query. Revoking would turn every such policy into an
-- error. Taking them out of the API's reach means moving them to a schema the API does not expose and rewriting
-- the policies that name them — a change of its own, not this one.
--
-- Re-runnable. ROLLBACK:
--   delete from public.schema_marks where backfilled;
--   alter table public.schema_marks drop column if exists checksum, drop column if exists applied_by, drop column if exists backfilled;

alter table public.schema_marks add column if not exists checksum   text;
alter table public.schema_marks add column if not exists applied_by text;
alter table public.schema_marks add column if not exists backfilled boolean not null default false;

comment on column public.schema_marks.checksum   is 'sha-256 of the migration file as applied by scripts/migrate.mjs; null when the file was run by hand';
comment on column public.schema_marks.applied_by is 'what applied the file (scripts/migrate.mjs writes it); null when the file was run by hand';
comment on column public.schema_marks.backfilled is 'true when the row was inferred by 0134 (migrations 0001-0090 predate the marks), not written when the migration ran';

insert into public.schema_marks (migration, note, backfilled)
select lpad(g::text, 4, '0'), 'applied before migrations recorded themselves; inferred by 0134 from the order of the chain', true
  from generate_series(1, 90) g
on conflict (migration) do nothing;

insert into public.schema_marks (migration, note)
values ('0134', 'schema_marks: checksum, applied_by, backfilled; 0001-0090 recorded as backfilled')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
