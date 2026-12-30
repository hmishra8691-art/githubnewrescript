-- LEFTOVER COPIES OF OLD DATA: LOOK FIRST, THEN DROP (platform audit 2026-12-30, gap 18).
--
-- NOT A MIGRATION, and `scripts/migrate.mjs` never runs it: dropping these deletes data for good, and that is the
-- owner's decision, made after looking. Run PART 1 in the SQL editor, read the result, and only then run PART 2.
--
-- WHAT THEY ARE
--   public.responses_unpartitioned_0111   the `responses` table as it was before migration 0111 partitioned it,
--                                         kept "until the new table has been seen working". It is not read or
--                                         written by the product. It is also outside the erasure path: a response
--                                         erased from `responses` since 0111 is still here.
--   schema pre0031                        copies of billing tables taken by hand before migration 0031 changed
--                                         them (wallets, wallet ledger, usage events, reservations, spending).
--                                         No migration created it and no code reads it. Only some databases
--                                         have it.
--
-- BEFORE PART 2: if you want a copy, export the tables (Table editor → Export, or pg_dump -t) and keep the file
-- wherever billing records are kept. After PART 2 there is no undo short of restoring a backup.

-- ============================================================================================ PART 1 — LOOK
select 'responses_unpartitioned_0111' as what, count(*) as rows, min(started_at) as oldest, max(started_at) as newest,
       pg_size_pretty(pg_total_relation_size('public.responses_unpartitioned_0111')) as size
  from public.responses_unpartitioned_0111;

-- rows in the old copy that are NOT in the live table. Expected: only responses deleted or erased since 0111.
-- If this lists responses you still need, STOP: something was not carried over.
select o.id, o.survey_id, o.status, o.started_at
  from public.responses_unpartitioned_0111 o
 where not exists (select 1 from public.responses r where r.id = o.id)
 order by o.started_at;

-- the billing copies (this errors with "schema pre0031 does not exist" on a database that never had them — then
-- there is nothing to drop there)
select c.relname as table_name, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from pre0031.%I', c.relname), false, true, '')))[1]::text::bigint as rows
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'pre0031' and c.relkind = 'r'
 order by 1;

-- ============================================================================================ PART 2 — DROP
-- Remove the two leading dashes from the lines you have decided on, then run them.

-- drop table if exists public.responses_unpartitioned_0111;
-- drop schema if exists pre0031 cascade;
