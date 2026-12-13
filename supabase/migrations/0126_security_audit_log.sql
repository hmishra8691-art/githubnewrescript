-- 0126 — the audit log as a security record (2026-12-13; security plan P1, "customer-facing security audit log").
--
-- WHAT WAS THERE. `audit_logs` has been written since 0001 and given a vocabulary in 0008 (143 events today, 149
-- call sites). It answered "what happened on this project". It could not answer a customer's security review, for
-- five reasons, each fixed below:
--
--   1. MOST ROWS NAMED NO WORKSPACE. `customer_id` was filled only where a call site passed it, so "everything that
--      happened in my organisation" could not be asked.                                        -> section 2, 5
--   2. DELETING A PROJECT DELETED ITS HISTORY. `survey_id` was `on delete cascade`: the one `project.deleted` row
--      survived (it carries no survey id) and every row that explained the project before it went with it.
--                                                                                               -> section 1
--   3. A ROW COULD BE CHANGED OR REMOVED. Nothing stopped an UPDATE or DELETE.                  -> section 3
--   4. A CHANGE WOULD NOT HAVE SHOWN. There was nothing to check a row against.                 -> section 2, 4
--   5. NOBODY IN THE CUSTOMER'S ORGANISATION COULD BE ALLOWED TO READ IT. The only reader above project level was
--      the platform administrator; the schema had no administrator of one workspace.            -> section 6
--
-- WHAT THIS DOES NOT DO, so nobody reads more into it than is there:
--   * It is tamper-EVIDENT, not tamper-proof. The owner of the database can drop a trigger; what the chain adds is
--     that an altered row, or a row removed from the middle, is found by `rescript_audit_verify`. Rows removed from
--     the END of a chain are not found by the chain alone: that needs the newest hash kept somewhere outside this
--     database, which is not built.
--   * Rows written before this migration are sealed BY this migration, in the order they are found. Their hashes
--     prove nothing about what happened to them before today.
--   * A transaction running at REPEATABLE READ or SERIALIZABLE that inserts while another insert for the same
--     workspace commits will fail on the unique index instead of being chained wrongly. The application inserts
--     through PostgREST at READ COMMITTED, where this does not arise.
--
-- Re-runnable. Rollback is at the foot of the file.

-- ============================================================ 1. the rows outlive what they describe

-- The id stays as a fact about the past; it no longer has to point at a row that still exists.
alter table public.audit_logs drop constraint if exists audit_logs_survey_id_fkey;
alter table public.audit_logs drop constraint if exists audit_logs_customer_id_fkey;

alter table public.audit_logs
  add column if not exists chain_seq bigint,
  add column if not exists prev_hash text,
  add column if not exists row_hash  text;

comment on column public.audit_logs.chain_seq is 'Position of the row in its workspace''s chain (0126). Rows with no workspace share one chain.';
comment on column public.audit_logs.prev_hash is 'row_hash of the row before it in the same chain (0126); null on the first.';
comment on column public.audit_logs.row_hash  is 'SHA-256 over prev_hash and the row''s own fields (0126); recomputed by rescript_audit_verify.';

-- one position per chain, and the lookup "newest row of this workspace" for the insert trigger
create unique index if not exists audit_logs_chain_idx
  on public.audit_logs ((coalesce(customer_id, '00000000-0000-0000-0000-000000000000'::uuid)), chain_seq);
-- the workspace's log, newest first
create index if not exists audit_logs_customer_idx on public.audit_logs (customer_id, created_at desc);

-- ============================================================ 2. every new row: a workspace, and a seal

create or replace function public.rescript_audit_row_hash(
  p_prev text, p_seq bigint, p_customer uuid, p_user uuid, p_session uuid, p_survey uuid,
  p_action text, p_entity text, p_entity_id text, p_ip_hash text, p_detail jsonb, p_at timestamptz
) returns text
language sql stable set search_path = public as $$
  select encode(sha256(convert_to(
    coalesce(p_prev, '')            || E'\x1f' || p_seq::text                    || E'\x1f' ||
    coalesce(p_customer::text, '')  || E'\x1f' || coalesce(p_user::text, '')     || E'\x1f' ||
    coalesce(p_session::text, '')   || E'\x1f' || coalesce(p_survey::text, '')   || E'\x1f' ||
    coalesce(p_action, '')          || E'\x1f' || coalesce(p_entity, '')         || E'\x1f' ||
    coalesce(p_entity_id, '')       || E'\x1f' || coalesce(p_ip_hash, '')        || E'\x1f' ||
    coalesce(p_detail::text, '{}')  || E'\x1f' ||
    to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
  'UTF8')), 'hex');
$$;

create or replace function public.rescript_audit_seal() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_key  uuid;
  v_seq  bigint;
  v_prev text;
begin
  -- the workspace: the project's, else the actor's own. A sign-in failure for an unknown account has neither and
  -- stays in the chain of rows without a workspace.
  if new.customer_id is null and new.survey_id is not null then
    select s.customer_id into new.customer_id from public.surveys s where s.id = new.survey_id;
  end if;
  if new.customer_id is null and new.user_id is not null then
    select p.customer_id into new.customer_id from public.profiles p where p.id = new.user_id;
  end if;

  v_key := coalesce(new.customer_id, '00000000-0000-0000-0000-000000000000'::uuid);
  -- one writer per chain at a time; released when the inserting transaction ends
  perform pg_advisory_xact_lock(hashtextextended('rescript.audit_logs:' || v_key::text, 0));

  select a.chain_seq, a.row_hash into v_seq, v_prev
    from public.audit_logs a
   where coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_key
     and a.chain_seq is not null
   order by a.chain_seq desc limit 1;

  new.chain_seq := coalesce(v_seq, 0) + 1;
  new.prev_hash := v_prev;
  new.row_hash  := public.rescript_audit_row_hash(
    new.prev_hash, new.chain_seq, new.customer_id, new.user_id, new.session_id, new.survey_id,
    new.action, new.entity, new.entity_id, new.ip_hash, new.detail, new.created_at);
  return new;
end $$;

revoke all on function public.rescript_audit_seal() from public, anon, authenticated;
revoke all on function public.rescript_audit_row_hash(text, bigint, uuid, uuid, uuid, uuid, text, text, text, text, jsonb, timestamptz) from public, anon, authenticated;

drop trigger if exists audit_logs_seal on public.audit_logs;
create trigger audit_logs_seal before insert on public.audit_logs
  for each row execute function public.rescript_audit_seal();

-- ============================================================ 3. append-only

-- The one way round it is `rescript.audit_maintenance`, set for the length of one transaction by this migration's
-- backfill and by `rescript_audit_purge` below, and for a session by the test scripts that reset a throwaway
-- database. It cannot be set through the REST API.
create or replace function public.rescript_audit_immutable() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('rescript.audit_maintenance', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    if tg_op = 'TRUNCATE' then return null; end if;
    return new;
  end if;
  raise exception 'audit_logs is append-only: % refused', tg_op using errcode = '42501';
end $$;

revoke all on function public.rescript_audit_immutable() from public, anon, authenticated;

drop trigger if exists audit_logs_immutable on public.audit_logs;
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function public.rescript_audit_immutable();
drop trigger if exists audit_logs_no_truncate on public.audit_logs;
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function public.rescript_audit_immutable();

-- ============================================================ 4. checking a chain, and the one sanctioned removal

-- Walks one workspace's chain, oldest to newest (the newest `p_max` rows of it), and stops at the first thing that
-- does not add up. `p_customer` null = the chain of rows without a workspace.
create or replace function public.rescript_audit_verify(p_customer uuid, p_max bigint default 200000)
returns table (checked bigint, first_seq bigint, last_seq bigint, unsealed bigint, broken_at bigint, reason text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_key   uuid := coalesce(p_customer, '00000000-0000-0000-0000-000000000000'::uuid);
  v_top   bigint;
  v_prev_seq bigint;
  v_prev_hash text;
  r record;
begin
  checked := 0; first_seq := null; last_seq := null; broken_at := null; reason := null;
  select count(*) into unsealed from public.audit_logs a
   where coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_key and a.chain_seq is null;
  select max(a.chain_seq) into v_top from public.audit_logs a
   where coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_key;

  for r in
    select a.* from public.audit_logs a
     where coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_key
       and a.chain_seq is not null
       and a.chain_seq > coalesce(v_top, 0) - greatest(p_max, 1)
     order by a.chain_seq
  loop
    if first_seq is null then
      first_seq := r.chain_seq;            -- the oldest row looked at: its prev_hash is taken on trust
    else
      if r.chain_seq <> v_prev_seq + 1 then
        broken_at := r.chain_seq; reason := 'rows missing before this one'; return next; return;
      end if;
      if r.prev_hash is distinct from v_prev_hash then
        broken_at := r.chain_seq; reason := 'does not follow the row before it'; return next; return;
      end if;
    end if;
    if r.row_hash is distinct from public.rescript_audit_row_hash(
         r.prev_hash, r.chain_seq, r.customer_id, r.user_id, r.session_id, r.survey_id,
         r.action, r.entity, r.entity_id, r.ip_hash, r.detail, r.created_at) then
      broken_at := r.chain_seq; reason := 'row changed after it was written'; return next; return;
    end if;
    checked := checked + 1; last_seq := r.chain_seq;
    v_prev_seq := r.chain_seq; v_prev_hash := r.row_hash;
  end loop;
  if unsealed > 0 then reason := 'rows without a seal'; end if;
  return next;
end $$;

revoke all on function public.rescript_audit_verify(uuid, bigint) from public, anon, authenticated;
grant execute on function public.rescript_audit_verify(uuid, bigint) to service_role;

-- Retention: removes one workspace's rows older than a date, never anything newer than a year, and writes that it
-- did so into the same log. Nothing in the application calls it yet (no retention schedule, no screen).
create or replace function public.rescript_audit_purge(p_customer uuid, p_before timestamptz, p_actor uuid default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_key uuid := coalesce(p_customer, '00000000-0000-0000-0000-000000000000'::uuid);
  n bigint;
begin
  if p_before is null or p_before > now() - interval '365 days' then
    raise exception 'audit rows are kept for at least 365 days: % is too recent', p_before using errcode = '22023';
  end if;
  perform set_config('rescript.audit_maintenance', 'on', true);
  delete from public.audit_logs a
   where coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_key
     and a.created_at < p_before;
  get diagnostics n = row_count;
  perform set_config('rescript.audit_maintenance', 'off', true);
  if n > 0 then
    insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
    values (p_customer, p_actor, 'audit.purged', 'audit_log', null, jsonb_build_object('rows', n, 'before', p_before));
  end if;
  return n;
end $$;

revoke all on function public.rescript_audit_purge(uuid, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.rescript_audit_purge(uuid, timestamptz, uuid) to service_role;

-- ============================================================ 5. the rows already there

do $$
declare
  r record;
  v_cur  uuid := null;
  v_seq  bigint;
  v_prev text;
begin
  perform set_config('rescript.audit_maintenance', 'on', true);
  -- nothing may take a chain position while the old rows are being numbered
  lock table public.audit_logs in share row exclusive mode;

  -- a workspace for the rows that can be given one; rows already sealed are left exactly as they are
  update public.audit_logs a set customer_id = s.customer_id
    from public.surveys s
   where a.chain_seq is null and a.customer_id is null and a.survey_id = s.id and s.customer_id is not null;
  update public.audit_logs a set customer_id = p.customer_id
    from public.profiles p
   where a.chain_seq is null and a.customer_id is null and a.user_id = p.id and p.customer_id is not null;

  for r in
    select a.id, coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) as k
      from public.audit_logs a
     where a.chain_seq is null
     order by 2, a.created_at, a.id
  loop
    if v_cur is distinct from r.k then
      v_cur := r.k; v_seq := null; v_prev := null;
      select a.chain_seq, a.row_hash into v_seq, v_prev from public.audit_logs a
       where coalesce(a.customer_id, '00000000-0000-0000-0000-000000000000'::uuid) = r.k and a.chain_seq is not null
       order by a.chain_seq desc limit 1;
      v_seq := coalesce(v_seq, 0);
    end if;
    v_seq := v_seq + 1;
    update public.audit_logs a
       set chain_seq = v_seq, prev_hash = v_prev,
           row_hash = public.rescript_audit_row_hash(v_prev, v_seq, a.customer_id, a.user_id, a.session_id, a.survey_id,
                                                     a.action, a.entity, a.entity_id, a.ip_hash, a.detail, a.created_at)
     where a.id = r.id
     returning a.row_hash into v_prev;
  end loop;
  perform set_config('rescript.audit_maintenance', 'off', true);
end $$;

-- ============================================================ 6. an administrator of one workspace

-- Not a sixth value of `profiles.role`: the role says what a person does on projects, and this says they may read
-- their own organisation's security log. Set by a platform administrator. A signed-in database role cannot write
-- it: 0055 limits `authenticated` to four named columns of `profiles`.
alter table public.profiles add column if not exists workspace_admin boolean not null default false;
comment on column public.profiles.workspace_admin is
  'May read the security log of their own workspace (0126). Granted by a platform administrator; grants nothing on projects.';

-- Answers only about the caller, like current_customer_id(). It has to be security definer and executable by a
-- signed-in database role: the policy below runs as that role, and reading `profiles` from inside a policy
-- recurses into the policies of `profiles` (tested: "infinite recursion detected in policy"). This adds one to the
-- six such functions the database linter already lists (see 0125).
create or replace function public.rescript_is_workspace_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.workspace_admin and p.status = 'active' and p.customer_id is not null
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.rescript_is_workspace_admin() from public, anon;
grant execute on function public.rescript_is_workspace_admin() to authenticated, service_role;

-- reading: a project's members for that project, a workspace administrator for their workspace, a platform
-- administrator for all.
--
-- `audit_read` is the policy 0001 created and nothing since removed: ANY member of a workspace may read every row
-- carrying that workspace's id. It mattered little while few rows carried one. With section 2 filling it on every
-- row it would hand the whole organisation's security log to each of its members, so it goes. (Found by
-- scripts/audit-log-sql-test.sql, whose ordinary member could read two rows they should not.)
drop policy if exists audit_read on public.audit_logs;
drop policy if exists audit_logs_member_read on public.audit_logs;
create policy audit_logs_member_read on public.audit_logs for select to authenticated
  using (
    (survey_id is not null and public.rescript_project_role(auth.uid(), survey_id) is not null)
    or public.rescript_is_platform_admin(auth.uid())
    or (customer_id is not null and customer_id = public.current_customer_id() and public.rescript_is_workspace_admin())
  );

insert into public.schema_marks (migration, note)
values ('0126', 'audit_logs: workspace on every row, append-only, hash chain, verify and purge; profiles.workspace_admin')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;

-- Rollback (the chain columns and the workspace ids already written can stay; they harm nothing):
--   drop trigger if exists audit_logs_seal on public.audit_logs;
--   drop trigger if exists audit_logs_immutable on public.audit_logs;
--   drop trigger if exists audit_logs_no_truncate on public.audit_logs;
--   drop function if exists public.rescript_audit_purge(uuid, timestamptz, uuid);
--   drop function if exists public.rescript_audit_verify(uuid, bigint);
--   drop function if exists public.rescript_audit_seal();
--   drop function if exists public.rescript_audit_immutable();
--   drop policy if exists audit_logs_member_read on public.audit_logs;
--   drop function if exists public.rescript_is_workspace_admin();
--   create policy audit_logs_member_read on public.audit_logs for select to authenticated using (
--     (survey_id is not null and public.rescript_project_role(auth.uid(), survey_id) is not null)
--     or public.rescript_is_platform_admin(auth.uid()));
--   alter table public.profiles drop column if exists workspace_admin;
--   create policy audit_read on public.audit_logs for select using (customer_id = public.current_customer_id() or public.current_role() = 'platform_admin');
--   -- only if every survey_id / customer_id in audit_logs still exists:
--   -- alter table public.audit_logs add constraint audit_logs_survey_id_fkey foreign key (survey_id) references public.surveys(id) on delete cascade;
--   -- alter table public.audit_logs add constraint audit_logs_customer_id_fkey foreign key (customer_id) references public.customers(id) on delete set null;
