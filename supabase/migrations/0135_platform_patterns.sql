-- 0135 — PATTERNS SEVERAL WORKSPACES AGREE ON, SHARED THROUGH A GATE (platform audit 2026-12-30, roadmap phase 6).
--
-- `import_lessons` (0122) is one workspace's own memory. This is the step above it: when several workspaces have
-- each settled the same kind of import question the same way, that agreement can be offered to a workspace with no
-- history of its own. `packages/import/src/platformKnowledge.ts` describes the gate; this is where it is held.
--
-- WHAT THE TABLES CAN HOLD, AND CANNOT. A pattern's key and a choice are checked by the database against a fixed
-- shape (a kind, a platform, a source type, a choice: short tokens joined by colons). A question's text, an answer,
-- a file name or an address does not fit that shape and cannot be stored, whatever the application sends. A vote
-- carries a keyed hash of the workspace, never its id: the table says how many workspaces, never which.
--
--   customers.share_import_patterns   the workspace's opt-in. Default false: nothing is shared until it is set.
--   platform_patterns                 one row per pattern: candidate, approved (with the approved choice, who,
--                                     when, a version), rejected or retired
--   platform_pattern_votes            one row per workspace per pattern: its settled choice
--
--   rescript_platform_pattern_vote     a workspace's settled choice for a pattern (replaces its earlier vote)
--   rescript_platform_pattern_unvote   withdraws every vote of one workspace (when it switches sharing off)
--   rescript_platform_pattern_tallies  each pattern with its workspaces per choice
--   rescript_platform_pattern_decide   approve / reject / retire. APPROVAL IS REFUSED BY THE DATABASE unless at
--                                      least 3 workspaces voted and at least three quarters chose the approved
--                                      choice — the same rule as PROMOTION_RULES, so the application cannot
--                                      approve past it
--
-- Service role only: row-level security on, no policy, nothing granted to anon or authenticated.
-- Re-runnable. ROLLBACK:
--   drop function if exists public.rescript_platform_pattern_decide(text, text, text, uuid, text), public.rescript_platform_pattern_tallies(),
--     public.rescript_platform_pattern_unvote(text), public.rescript_platform_pattern_vote(text, text, text, text);
--   drop table if exists public.platform_pattern_votes, public.platform_patterns;
--   alter table public.customers drop column if exists share_import_patterns;

alter table public.customers add column if not exists share_import_patterns boolean not null default false;
comment on column public.customers.share_import_patterns is 'opt-in (0135): this workspace''s settled import choices count toward shared patterns. Only the choice is counted, under a keyed hash of the workspace.';

create table if not exists public.platform_patterns (
  key             text primary key check (key ~ '^(clarification|type)(:[A-Za-z0-9_.+-]{1,48}){2,3}$'),
  kind            text not null check (kind in ('clarification', 'type_change')),
  status          text not null default 'candidate' check (status in ('candidate', 'approved', 'rejected', 'retired')),
  approved_choice text check (approved_choice is null or approved_choice ~ '^[A-Za-z0-9_.+-]{1,48}(:[A-Za-z0-9_.+-]{1,48}){0,2}$'),
  version         integer not null default 0 check (version >= 0),
  decided_by      uuid,
  decided_at      timestamptz,
  note            text check (note is null or char_length(note) <= 500),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status <> 'approved' or approved_choice is not null)
);
comment on table public.platform_patterns is 'Import patterns several workspaces settled the same way (0135). Keys and choices are tokens only, by check constraint: no customer content can be stored. Service role only.';

create table if not exists public.platform_pattern_votes (
  key        text not null references public.platform_patterns(key) on delete cascade,
  voter      text not null check (voter ~ '^[0-9a-f]{32}$'),
  choice     text not null check (choice ~ '^[A-Za-z0-9_.+-]{1,48}(:[A-Za-z0-9_.+-]{1,48}){0,2}$'),
  updated_at timestamptz not null default now(),
  primary key (key, voter)
);
comment on table public.platform_pattern_votes is 'One settled choice per workspace per pattern (0135). `voter` is a keyed hash of the workspace: how many, never which. Service role only.';

alter table public.platform_patterns enable row level security;
alter table public.platform_pattern_votes enable row level security;
revoke all on table public.platform_patterns, public.platform_pattern_votes from public, anon, authenticated;

create or replace function public.rescript_platform_pattern_vote(p_key text, p_kind text, p_choice text, p_voter text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.platform_patterns (key, kind) values (p_key, p_kind) on conflict (key) do nothing;
  insert into public.platform_pattern_votes (key, voter, choice) values (p_key, p_voter, p_choice)
  on conflict (key, voter) do update set choice = excluded.choice, updated_at = now();
end $$;

create or replace function public.rescript_platform_pattern_unvote(p_voter text)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.platform_pattern_votes where voter = p_voter;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.rescript_platform_pattern_tallies()
returns table (key text, kind text, status text, approved_choice text, version integer, decided_at timestamptz, workspaces integer, choices jsonb)
language sql stable security definer set search_path = public as $$
  select p.key, p.kind, p.status, p.approved_choice, p.version, p.decided_at,
         coalesce((select count(*)::int from public.platform_pattern_votes v where v.key = p.key), 0),
         coalesce((select jsonb_object_agg(c.choice, c.n) from (select v.choice, count(*)::int as n from public.platform_pattern_votes v where v.key = p.key group by v.choice) c), '{}'::jsonb)
    from public.platform_patterns p
   order by p.key;
$$;

create or replace function public.rescript_platform_pattern_decide(p_key text, p_action text, p_choice text, p_by uuid, p_note text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare total integer; agree integer;
begin
  if p_action not in ('approve', 'reject', 'retire') then raise exception 'unknown action %', p_action; end if;
  if not exists (select 1 from public.platform_patterns where key = p_key) then raise exception 'no such pattern'; end if;
  if p_action = 'approve' then
    select count(*), count(*) filter (where choice = p_choice) into total, agree from public.platform_pattern_votes where key = p_key;
    if total < 3 then raise exception 'not enough workspaces: % of the 3 needed', total; end if;
    if agree::numeric / total < 0.75 then raise exception 'workspaces disagree: % of % chose this', agree, total; end if;
    update public.platform_patterns set status = 'approved', approved_choice = p_choice, version = version + 1, decided_by = p_by, decided_at = now(), note = p_note, updated_at = now() where key = p_key;
    return 'approved';
  end if;
  update public.platform_patterns
     set status = case p_action when 'reject' then 'rejected' else 'retired' end,
         decided_by = p_by, decided_at = now(), note = p_note, updated_at = now()
   where key = p_key;
  return case p_action when 'reject' then 'rejected' else 'retired' end;
end $$;

revoke all on function public.rescript_platform_pattern_vote(text, text, text, text) from public, anon, authenticated;
revoke all on function public.rescript_platform_pattern_unvote(text) from public, anon, authenticated;
revoke all on function public.rescript_platform_pattern_tallies() from public, anon, authenticated;
revoke all on function public.rescript_platform_pattern_decide(text, text, text, uuid, text) from public, anon, authenticated;

insert into public.schema_marks (migration, note)
values ('0135', 'platform_patterns, platform_pattern_votes, customers.share_import_patterns: settled import choices shared through a gate')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
