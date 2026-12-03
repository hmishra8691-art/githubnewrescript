-- 0123 — rescript_rtid_resolve can mint an identity (2026-12-03).
--
-- WHAT WAS WRONG. The function is `security definer set search_path = public` and creates a new Trust ID with
-- `gen_random_bytes(12)`. On Supabase that function belongs to pgcrypto in the schema `extensions`, which is not on
-- the function's search path, so every call that reached the mint failed with
--     42883: function gen_random_bytes(integer) does not exist
-- and the whole call rolled back. The runtime treats a failed identity check as "admit" (a respondent is never
-- turned away because this subsystem failed), so nothing surfaced: respondents were admitted, and no Trust ID, no
-- ledger row and no duplicate check was ever made. Production had zero rows in respondent_trust_ids when this was
-- found. Found by applying every migration to a clean staging database and calling the function there.
--
-- THE FIX. The function's own search path gains `extensions`. Nothing else about it changes. A schema that does not
-- exist (a plain Postgres where pgcrypto is in public) is ignored. Re-runnable.
alter function public.rescript_rtid_resolve(uuid, jsonb, uuid, text, uuid) set search_path = public, extensions;

-- Guard: any other function that calls pgcrypto by bare name with a search path that cannot see it would fail the same
-- way. There is none today; this stops the migration, loudly, if one is added before it.
do $$
declare bad text;
begin
  select string_agg(p.proname, ', ') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and p.prosrc ~ '(^|[^.a-z_])(gen_random_bytes|digest|hmac|crypt|gen_salt)\s*\('
     and p.proconfig is not null
     and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
     and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%' and c like '%extensions%')
     and exists (select 1 from pg_extension e join pg_namespace en on en.oid = e.extnamespace where e.extname = 'pgcrypto' and en.nspname = 'extensions');
  if bad is not null then
    raise exception 'These functions call pgcrypto by bare name with a search path that cannot see it: %', bad;
  end if;
end $$;

insert into public.schema_marks (migration, note) values ('0123', 'rescript_rtid_resolve search path includes extensions')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
