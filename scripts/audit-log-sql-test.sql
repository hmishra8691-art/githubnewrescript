-- ============================================================================
-- THE SECURITY AUDIT LOG (migration 0126) — proved against a real Postgres.
-- ============================================================================
--
--   psql -d <a database with every migration applied> -v ON_ERROR_STOP=1 -f scripts/audit-log-sql-test.sql
--
-- What 0126 promises is enforced by triggers, an index and a policy, so it is tested where those run: every new row
-- names a workspace and joins that workspace's chain, a row cannot be changed or removed, a change made behind the
-- trigger's back is found, a deleted project keeps its history, and a workspace administrator reads their own
-- workspace and no other. Run by the `migrations` job of verify.yml after the chain is applied.

\set ON_ERROR_STOP on
set client_min_messages = warning;

create temporary table checks (n serial, name text, ok boolean, got text, want text);
grant all on checks to public;
grant usage on sequence checks_n_seq to public;

create or replace function pg_temp.check_eq(p_name text, p_got text, p_want text) returns void
language plpgsql as $$
begin
  insert into checks (name, ok, got, want)
  values (p_name, p_got is not distinct from p_want, coalesce(p_got,'<null>'), coalesce(p_want,'<null>'));
end $$;

-- runs a statement that must be refused; records the SQLSTATE it was refused with
create or replace function pg_temp.refused(p_name text, p_sql text, p_state text) returns void
language plpgsql as $$
declare v text := 'not refused';
begin
  begin execute p_sql; exception when others then v := sqlstate; end;
  perform pg_temp.check_eq(p_name, v, p_state);
end $$;

-- ---------------------------------------------------------------- fixture

set rescript.audit_maintenance = 'on';
do $$
begin
  delete from public.audit_logs where customer_id in ('cccc2222-0000-0000-0000-00000000000a','cccc2222-0000-0000-0000-00000000000b')
     or user_id in ('3333aaaa-0000-0000-0000-000000000001','3333aaaa-0000-0000-0000-000000000002','3333aaaa-0000-0000-0000-000000000003')
     or detail ->> 'fixture' = 'audit-log-sql-test';
  delete from public.surveys where id in ('aaaa2222-0000-0000-0000-00000000000a','aaaa2222-0000-0000-0000-00000000000b');
  delete from public.profiles where id in ('3333aaaa-0000-0000-0000-000000000001','3333aaaa-0000-0000-0000-000000000002','3333aaaa-0000-0000-0000-000000000003');
  delete from auth.users where id in ('3333aaaa-0000-0000-0000-000000000001','3333aaaa-0000-0000-0000-000000000002','3333aaaa-0000-0000-0000-000000000003');
  delete from public.customers where id in ('cccc2222-0000-0000-0000-00000000000a','cccc2222-0000-0000-0000-00000000000b');
end $$;
reset rescript.audit_maintenance;

insert into public.customers (id, slug, name) values
  ('cccc2222-0000-0000-0000-00000000000a', 'audit-test-a', 'Audit Test A'),
  ('cccc2222-0000-0000-0000-00000000000b', 'audit-test-b', 'Audit Test B');

alter table auth.users disable trigger on_auth_user_created;
insert into auth.users (id, email) values
  ('3333aaaa-0000-0000-0000-000000000001', 'admin-a@audit.test'),
  ('3333aaaa-0000-0000-0000-000000000002', 'member-a@audit.test'),
  ('3333aaaa-0000-0000-0000-000000000003', 'admin-b@audit.test');
alter table auth.users enable trigger on_auth_user_created;

insert into public.profiles (id, customer_id, email, full_name, role, user_code, status, workspace_admin) values
  ('3333aaaa-0000-0000-0000-000000000001', 'cccc2222-0000-0000-0000-00000000000a', 'admin-a@audit.test',  'Admin A',  'researcher', 'USR-96001', 'active', true),
  ('3333aaaa-0000-0000-0000-000000000002', 'cccc2222-0000-0000-0000-00000000000a', 'member-a@audit.test', 'Member A', 'researcher', 'USR-96002', 'active', false),
  ('3333aaaa-0000-0000-0000-000000000003', 'cccc2222-0000-0000-0000-00000000000b', 'admin-b@audit.test',  'Admin B',  'researcher', 'USR-96003', 'active', true);

insert into public.surveys (id, code, title, status, owner_id, customer_id) values
  ('aaaa2222-0000-0000-0000-00000000000a', 'AUD-A', 'Audit study A', 'draft', '3333aaaa-0000-0000-0000-000000000002', 'cccc2222-0000-0000-0000-00000000000a'),
  ('aaaa2222-0000-0000-0000-00000000000b', 'AUD-B', 'Audit study B', 'draft', '3333aaaa-0000-0000-0000-000000000003', 'cccc2222-0000-0000-0000-00000000000b');

-- ---------------------------------------------------------------- 1. a workspace on every row

insert into public.audit_logs (user_id, survey_id, action, entity, entity_id, detail) values
  ('3333aaaa-0000-0000-0000-000000000002', 'aaaa2222-0000-0000-0000-00000000000a', 'survey.saved', 'survey', 'aaaa2222-0000-0000-0000-00000000000a', '{"fixture":"audit-log-sql-test"}');
insert into public.audit_logs (user_id, action, entity, entity_id, detail) values
  ('3333aaaa-0000-0000-0000-000000000002', 'user.logged_in', 'user', '3333aaaa-0000-0000-0000-000000000002', '{"fixture":"audit-log-sql-test"}');
insert into public.audit_logs (action, entity, detail) values
  ('user.login_failed', 'user', '{"fixture":"audit-log-sql-test","identifier":"nobody"}');
-- three rows in ONE statement, for workspace B
insert into public.audit_logs (user_id, action, entity, detail)
  select '3333aaaa-0000-0000-0000-000000000003', 'user.logged_in', 'user', jsonb_build_object('fixture','audit-log-sql-test','n', g)
    from generate_series(1, 3) g;

select pg_temp.check_eq('a row with only a project is given the project''s workspace',
  (select customer_id::text from public.audit_logs where action = 'survey.saved' and survey_id = 'aaaa2222-0000-0000-0000-00000000000a'),
  'cccc2222-0000-0000-0000-00000000000a');
select pg_temp.check_eq('a row with only an actor is given the actor''s workspace',
  (select customer_id::text from public.audit_logs where action = 'user.logged_in' and user_id = '3333aaaa-0000-0000-0000-000000000002'),
  'cccc2222-0000-0000-0000-00000000000a');
select pg_temp.check_eq('a row with neither stays without a workspace, and is still sealed',
  (select (customer_id is null and row_hash is not null)::text from public.audit_logs where detail ->> 'identifier' = 'nobody' and detail ->> 'fixture' = 'audit-log-sql-test'),
  'true');

-- ---------------------------------------------------------------- 2. the chain

select pg_temp.check_eq('workspace A: positions 1 and 2',
  (select string_agg(chain_seq::text, ',' order by chain_seq) from public.audit_logs where customer_id = 'cccc2222-0000-0000-0000-00000000000a'), '1,2');
select pg_temp.check_eq('workspace A: the second row carries the first row''s hash',
  (select (b.prev_hash = a.row_hash)::text from public.audit_logs a, public.audit_logs b
    where a.customer_id = 'cccc2222-0000-0000-0000-00000000000a' and a.chain_seq = 1
      and b.customer_id = a.customer_id and b.chain_seq = 2), 'true');
select pg_temp.check_eq('workspace B: three rows of one statement take positions 1, 2, 3',
  (select string_agg(chain_seq::text, ',' order by chain_seq) from public.audit_logs where customer_id = 'cccc2222-0000-0000-0000-00000000000b'), '1,2,3');
select pg_temp.check_eq('workspace B: each follows the one before',
  (select count(*)::text from public.audit_logs b join public.audit_logs a
      on a.customer_id = b.customer_id and a.chain_seq = b.chain_seq - 1 and a.row_hash = b.prev_hash
    where b.customer_id = 'cccc2222-0000-0000-0000-00000000000b'), '2');
select pg_temp.check_eq('verify: workspace A adds up',
  (select format('%s/%s/%s', checked, coalesce(broken_at::text,'-'), coalesce(reason,'-')) from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000a')), '2/-/-');
select pg_temp.check_eq('verify: workspace B adds up',
  (select format('%s/%s/%s', checked, coalesce(broken_at::text,'-'), coalesce(reason,'-')) from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000b')), '3/-/-');

-- ---------------------------------------------------------------- 3. append-only

select pg_temp.refused('an UPDATE is refused',
  $q$update public.audit_logs set action = 'user.logged_out' where customer_id = 'cccc2222-0000-0000-0000-00000000000a'$q$, '42501');
select pg_temp.refused('a DELETE is refused',
  $q$delete from public.audit_logs where customer_id = 'cccc2222-0000-0000-0000-00000000000a'$q$, '42501');
select pg_temp.refused('a TRUNCATE is refused', $q$truncate public.audit_logs$q$, '42501');
select pg_temp.check_eq('and nothing went', (select count(*)::text from public.audit_logs where customer_id = 'cccc2222-0000-0000-0000-00000000000a'), '2');

-- ---------------------------------------------------------------- 4. a deleted project keeps its history

delete from public.surveys where id = 'aaaa2222-0000-0000-0000-00000000000a';
select pg_temp.check_eq('the project is gone', (select count(*)::text from public.surveys where id = 'aaaa2222-0000-0000-0000-00000000000a'), '0');
select pg_temp.check_eq('its audit row is still there, still naming it',
  (select count(*)::text from public.audit_logs where survey_id = 'aaaa2222-0000-0000-0000-00000000000a'), '1');
select pg_temp.check_eq('and the chain still adds up',
  (select coalesce(reason, 'ok') from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000a')), 'ok');

-- ---------------------------------------------------------------- 5. who may read (row-level security)

-- Supabase grants table privileges to `authenticated` by default and leaves the deciding to the policies; a plain
-- Postgres (the CI database) does not, so the grant is made here for the length of this section if it is missing.
select not has_table_privilege('authenticated', 'public.audit_logs', 'select') as lend_grant \gset
\if :lend_grant
  grant select on public.audit_logs to authenticated;
\endif

create or replace function pg_temp.seen_by(p_user uuid) returns text
language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  set local role authenticated;
  select format('A=%s B=%s none=%s',
           count(*) filter (where customer_id = 'cccc2222-0000-0000-0000-00000000000a'),
           count(*) filter (where customer_id = 'cccc2222-0000-0000-0000-00000000000b'),
           count(*) filter (where customer_id is null and detail ->> 'fixture' = 'audit-log-sql-test'))
    into v from public.audit_logs;
  reset role;
  return v;
end $$;

select pg_temp.check_eq('workspace A''s administrator reads workspace A and nothing else',
  pg_temp.seen_by('3333aaaa-0000-0000-0000-000000000001'), 'A=2 B=0 none=0');
select pg_temp.check_eq('workspace B''s administrator reads workspace B (and, as a member, their own project)',
  pg_temp.seen_by('3333aaaa-0000-0000-0000-000000000003'), 'A=0 B=3 none=0');
select pg_temp.check_eq('an ordinary member of A reads no workspace row (their project is deleted)',
  pg_temp.seen_by('3333aaaa-0000-0000-0000-000000000002'), 'A=0 B=0 none=0');

select pg_temp.check_eq('a signed-in database role has no right to write profiles.workspace_admin',
  has_column_privilege('authenticated', 'public.profiles', 'workspace_admin', 'update')::text, 'false');

\if :lend_grant
  revoke select on public.audit_logs from authenticated;
\endif

select pg_temp.check_eq('anon and a signed-in role cannot call verify or purge',
  (select string_agg(r || ':' || has_function_privilege(r, f, 'execute')::text, ' ' order by r, f)
     from unnest(array['anon','authenticated']) r,
          unnest(array['public.rescript_audit_verify(uuid, bigint)','public.rescript_audit_purge(uuid, timestamptz, uuid)']) f),
  'anon:false anon:false authenticated:false authenticated:false');

-- ---------------------------------------------------------------- 6. a change behind the trigger's back is found

-- what someone with the database owner's rights could do; the point is that it shows afterwards
set rescript.audit_maintenance = 'on';
update public.audit_logs set detail = detail || '{"n": 99}' where customer_id = 'cccc2222-0000-0000-0000-00000000000b' and chain_seq = 2;
reset rescript.audit_maintenance;
select pg_temp.check_eq('an altered row is named',
  (select format('%s: %s', broken_at, reason) from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000b')), '2: row changed after it was written');

set rescript.audit_maintenance = 'on';
update public.audit_logs set detail = detail || '{"n": 2}' where customer_id = 'cccc2222-0000-0000-0000-00000000000b' and chain_seq = 2;
reset rescript.audit_maintenance;
select pg_temp.check_eq('put back exactly, it adds up again',
  (select coalesce(reason, 'ok') from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000b')), 'ok');

set rescript.audit_maintenance = 'on';
delete from public.audit_logs where customer_id = 'cccc2222-0000-0000-0000-00000000000b' and chain_seq = 2;
reset rescript.audit_maintenance;
select pg_temp.check_eq('a row removed from the middle is noticed at the next one',
  (select format('%s: %s', broken_at, reason) from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000b')), '3: rows missing before this one');

-- ---------------------------------------------------------------- 7. retention

insert into public.audit_logs (user_id, action, entity, detail, created_at) values
  ('3333aaaa-0000-0000-0000-000000000002', 'user.logged_in', 'user', '{"fixture":"audit-log-sql-test","old":true}', now() - interval '3 years');
select pg_temp.refused('purge refuses a date inside the last year',
  $q$select public.rescript_audit_purge('cccc2222-0000-0000-0000-00000000000a', now() - interval '30 days')$q$, '22023');
select pg_temp.check_eq('purge removes what is older than the date',
  public.rescript_audit_purge('cccc2222-0000-0000-0000-00000000000a', now() - interval '2 years', '3333aaaa-0000-0000-0000-000000000001')::text, '1');
select pg_temp.check_eq('and says so in the same log',
  (select format('%s by %s', detail ->> 'rows', user_id) from public.audit_logs
    where customer_id = 'cccc2222-0000-0000-0000-00000000000a' and action = 'audit.purged'), '1 by 3333aaaa-0000-0000-0000-000000000001');
select pg_temp.check_eq('the newer rows are untouched and the chain adds up',
  (select format('%s %s', checked, coalesce(reason, 'ok')) from public.rescript_audit_verify('cccc2222-0000-0000-0000-00000000000a')), '3 ok');
select pg_temp.check_eq('the maintenance switch is off again after a purge',
  coalesce(nullif(current_setting('rescript.audit_maintenance', true), ''), 'off'), 'off');

-- ---------------------------------------------------------------- report

\pset format unaligned
\pset tuples_only on
select format('  %s  %s%s',
              case when ok then ' ok ' else 'FAIL' end,
              name,
              case when ok then '' else format('   got %s, want %s', got, want) end)
from checks order by n;

select format('%s checks, %s failed', count(*), count(*) filter (where not ok)) from checks;

do $$
declare bad integer;
begin
  select count(*) into bad from checks where not ok;
  if bad > 0 then raise exception '% assertion(s) failed', bad; end if;
end $$;
