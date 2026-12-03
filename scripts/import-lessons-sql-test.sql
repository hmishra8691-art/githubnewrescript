-- I11 — migration 0122 on a scratch PostgreSQL (never on a real database: it creates stand-in tables).
--   psql -v ON_ERROR_STOP=1 -f scripts/import-lessons-sql-test.sql      (run from the repository root)
-- Expect: the migration applies twice without error; workspace 1 holds randomize:all 3, randomize:none 1 (seen 4)
-- and the type row (seen 5); workspace 2 holds only its own row (seen 1).
create table if not exists public.customers (id uuid primary key);
create table if not exists public.schema_marks (migration text primary key, note text, applied_at timestamptz default now());
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
\i supabase/migrations/0122_import_lessons.sql
\i supabase/migrations/0122_import_lessons.sql
insert into public.customers values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222') on conflict do nothing;
select public.rescript_import_lesson_add('11111111-1111-4111-8111-111111111111', 'clarification:randomize_scope:qualtrics', 'clarification', '{"randomize:all": 1}', null);
select public.rescript_import_lesson_add('11111111-1111-4111-8111-111111111111', 'clarification:randomize_scope:qualtrics', 'clarification', '{"randomize:all": 2, "randomize:none": 1}', null);
select public.rescript_import_lesson_add('22222222-2222-4222-8222-222222222222', 'clarification:randomize_scope:qualtrics', 'clarification', '{"keep": 1}', null);
select public.rescript_import_lesson_add('11111111-1111-4111-8111-111111111111', 'type:qualtrics:TE/SL:open_text', 'type_change', '{"to:numeric": 2, "kept": 3}', null);
select customer_id, key, choices, seen from public.import_lessons order by customer_id, key;
