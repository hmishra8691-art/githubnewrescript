-- 0122 — WHAT A WORKSPACE CHOSE ON EARLIER IMPORTS (Level 5 roadmap I11, Phase 3, 2026-12-03).
--
--   import_lessons   one row per thing decided during imports, per workspace, with a tally of the choices made.
--
--     key       what was being decided:
--                 clarification:<kind>:<platform>               an open question of that kind (how to shuffle, where
--                                                               a field comes from …)
--                 type:<platform>:<source type>:<imported as>   a question of that source type, as it was imported
--     kind      clarification | type_change
--     choices   { "<choice>": <times> } — for a clarification the general choice made (randomize:fix_special,
--               embedded:url, keep …); for a type the type the person changed it to (to:numeric) or "kept"
--     seen      the sum of the tallies
--
--   It holds patterns and counts only: no question text, no answers, no file name.
--
--   rescript_import_lesson_add   adds tallies to a row in one statement, so two imports finishing at once both count.
--
-- Additive. Row-level security on, no policy (service role only, after the route's own checks).
--
-- Rollback:
--   drop function if exists public.rescript_import_lesson_add(uuid, text, text, jsonb, uuid);
--   drop table if exists public.import_lessons;

create table if not exists public.import_lessons (
  id           bigint generated always as identity primary key,
  customer_id  uuid not null references public.customers(id) on delete cascade,
  key          text not null check (char_length(key) between 1 and 200),
  kind         text not null check (kind in ('clarification', 'type_change')),
  choices      jsonb not null default '{}'::jsonb check (jsonb_typeof(choices) = 'object' and pg_column_size(choices) <= 20000),
  seen         integer not null default 0 check (seen >= 0),
  updated_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (customer_id, key)
);
alter table public.import_lessons enable row level security;

create or replace function public.rescript_import_lesson_add(p_customer uuid, p_key text, p_kind text, p_choices jsonb, p_by uuid)
returns void
language sql
as $$
  insert into public.import_lessons as l (customer_id, key, kind, choices, seen, updated_by)
  select p_customer, p_key, p_kind, p_choices,
         coalesce((select sum((v)::int) from jsonb_each_text(p_choices) as e(k, v)), 0)::int,
         p_by
  on conflict (customer_id, key) do update set
    choices = (
      select coalesce(jsonb_object_agg(u.k, coalesce((l.choices ->> u.k)::int, 0) + coalesce((excluded.choices ->> u.k)::int, 0)), '{}'::jsonb)
      from (select jsonb_object_keys(l.choices) as k union select jsonb_object_keys(excluded.choices)) as u
    ),
    seen = l.seen + excluded.seen,
    updated_by = excluded.updated_by,
    updated_at = now();
$$;
revoke all on function public.rescript_import_lesson_add(uuid, text, text, jsonb, uuid) from public, anon, authenticated;

insert into public.schema_marks (migration, note) values ('0122', 'import_lessons: what a workspace chose on earlier imports, used on the next one (I11)')
on conflict (migration) do update set applied_at = now(), note = excluded.note;
