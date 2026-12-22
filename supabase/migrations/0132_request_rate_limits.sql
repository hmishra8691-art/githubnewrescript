-- 0132 — single sign-on, patch 6: a rate limit for the requests anyone can make without signing in (2026-12-22).
--
-- Three addresses answer people who are not signed in yet and were not limited at all:
--   /api/auth/sso/start            "does this e-mail address sign in through an identity provider?"
--   /api/auth/workspace-invite     "what is this invitation?"   (answers only to a 32-byte token)
--   /api/workspace/join            accepting an invitation      (signed in, but a token is being tried)
-- The password form has its own throttle (login_attempts, 0008); it is deliberately not reused: a burst of
-- look-ups must never lock anybody's password sign-in.
--
-- The application runs on short-lived server instances, so a counter kept in memory limits nothing. This one is
-- in the database: one row per request, counted over a window, per bucket and per caller. The caller is a HASH
-- (of the address's network source, or a user id); no address is stored. Rows are removed as soon as they are
-- older than the longest window anyone asks about (an hour), by the same call that counts.
--
-- `rescript_rate_hit` records the request and answers whether it is within the limit. A request over the limit
-- is still recorded, so hammering does not reset its own window.
--
-- Re-runnable. Rollback:
--   drop function if exists public.rescript_rate_hit(text, text, integer, integer);
--   drop table if exists public.request_rate_events;

create table if not exists public.request_rate_events (
  id        bigint generated always as identity primary key,
  bucket    text not null check (char_length(bucket) between 1 and 60),
  key_hash  text not null check (char_length(key_hash) between 8 and 128),
  at        timestamptz not null default now()
);
create index if not exists request_rate_events_lookup_idx on public.request_rate_events (bucket, key_hash, at desc);
create index if not exists request_rate_events_at_idx on public.request_rate_events (at);

alter table public.request_rate_events enable row level security;
revoke all on table public.request_rate_events from public, anon, authenticated;
grant all on table public.request_rate_events to service_role;

create or replace function public.rescript_rate_hit(p_bucket text, p_key_hash text, p_window_seconds integer, p_limit integer)
returns table (allowed boolean, hits integer, retry_after_seconds integer)
language plpgsql security definer set search_path = public as $$
declare
  w integer := greatest(1, least(coalesce(p_window_seconds, 60), 3600));
  n integer;
  oldest timestamptz;
begin
  insert into public.request_rate_events (bucket, key_hash) values (p_bucket, p_key_hash);
  select count(*), min(e.at) into n, oldest
    from public.request_rate_events e
   where e.bucket = p_bucket and e.key_hash = p_key_hash and e.at > now() - make_interval(secs => w);
  -- housekeeping, a little at a time so no single request pays for a large clean-up
  delete from public.request_rate_events e
   where e.id in (select d.id from public.request_rate_events d where d.at < now() - interval '1 hour' order by d.at limit 200);
  return query select n <= p_limit, n,
    case when n <= p_limit then 0 else greatest(1, ceil(extract(epoch from (oldest + make_interval(secs => w) - now())))::integer) end;
end $$;
revoke all on function public.rescript_rate_hit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.rescript_rate_hit(text, text, integer, integer) to service_role;

insert into public.schema_marks (migration, note)
values ('0132', 'request_rate_events + rescript_rate_hit: a database rate limit for the unauthenticated sign-in and invitation look-ups')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
