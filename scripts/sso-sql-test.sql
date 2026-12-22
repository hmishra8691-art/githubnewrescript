-- ============================================================================
-- SINGLE SIGN-ON, THE TABLES (migration 0127) — proved against a real Postgres.
-- ============================================================================
--   psql -d <a database with every migration applied> -v ON_ERROR_STOP=1 -f scripts/sso-sql-test.sql
--
-- The rules that must hold whatever the application does: a domain is verified for one workspace at a time, a
-- workspace has one provider, a connection cannot be switched on half-configured or required untested, and the
-- API roles can read none of it. Run by the `migrations` job of verify.yml.

\set ON_ERROR_STOP on
set client_min_messages = warning;

create temporary table checks (n serial, name text, ok boolean, got text, want text);
create or replace function pg_temp.check_eq(p_name text, p_got text, p_want text) returns void
language plpgsql as $$
begin
  insert into checks (name, ok, got, want) values (p_name, p_got is not distinct from p_want, coalesce(p_got,'<null>'), coalesce(p_want,'<null>'));
end $$;
create or replace function pg_temp.refused(p_name text, p_sql text, p_state text) returns void
language plpgsql as $$
declare v text := 'not refused';
begin
  begin execute p_sql; exception when others then v := sqlstate; end;
  perform pg_temp.check_eq(p_name, v, p_state);
end $$;

-- ---------------------------------------------------------------- fixture
delete from public.sso_connections where customer_id in ('cccc3333-0000-0000-0000-00000000000a','cccc3333-0000-0000-0000-00000000000b');
delete from public.sso_domains where customer_id in ('cccc3333-0000-0000-0000-00000000000a','cccc3333-0000-0000-0000-00000000000b');
delete from public.customers where id in ('cccc3333-0000-0000-0000-00000000000a','cccc3333-0000-0000-0000-00000000000b');
insert into public.customers (id, slug, name) values
  ('cccc3333-0000-0000-0000-00000000000a', 'sso-test-a', 'SSO Test A'),
  ('cccc3333-0000-0000-0000-00000000000b', 'sso-test-b', 'SSO Test B');

-- ---------------------------------------------------------------- 1. domains
insert into public.sso_domains (customer_id, domain, token) values
  ('cccc3333-0000-0000-0000-00000000000a', 'acme.example', repeat('a', 43)),
  ('cccc3333-0000-0000-0000-00000000000b', 'acme.example', repeat('b', 43));
select pg_temp.check_eq('two workspaces may both have a domain pending', (select count(*)::text from public.sso_domains where domain = 'acme.example'), '2');

update public.sso_domains set status = 'verified', verified_at = now() where customer_id = 'cccc3333-0000-0000-0000-00000000000a' and domain = 'acme.example';
select pg_temp.refused('a domain verified for one workspace cannot be verified for another',
  $q$update public.sso_domains set status = 'verified', verified_at = now() where customer_id = 'cccc3333-0000-0000-0000-00000000000b' and domain = 'acme.example'$q$, '23505');
select pg_temp.refused('a workspace cannot claim the same domain twice',
  $q$insert into public.sso_domains (customer_id, domain, token) values ('cccc3333-0000-0000-0000-00000000000a', 'acme.example', repeat('c', 43))$q$, '23505');
select pg_temp.refused('verified needs a date', $q$update public.sso_domains set verified_at = null where customer_id = 'cccc3333-0000-0000-0000-00000000000a'$q$, '23514');
select pg_temp.refused('an upper-case domain is refused', $q$insert into public.sso_domains (customer_id, domain, token) values ('cccc3333-0000-0000-0000-00000000000a', 'Acme.Example', repeat('c', 43))$q$, '23514');
select pg_temp.refused('a bare word is not a domain', $q$insert into public.sso_domains (customer_id, domain, token) values ('cccc3333-0000-0000-0000-00000000000a', 'localhost', repeat('c', 43))$q$, '23514');
select pg_temp.refused('nor is an address with a path', $q$insert into public.sso_domains (customer_id, domain, token) values ('cccc3333-0000-0000-0000-00000000000a', 'acme.example/x', repeat('c', 43))$q$, '23514');
select pg_temp.refused('a short token is refused', $q$insert into public.sso_domains (customer_id, domain, token) values ('cccc3333-0000-0000-0000-00000000000a', 'other.example', 'short')$q$, '23514');

-- a lapsed domain frees the name for another workspace
update public.sso_domains set status = 'lapsed' where customer_id = 'cccc3333-0000-0000-0000-00000000000a' and domain = 'acme.example';
update public.sso_domains set status = 'verified', verified_at = now() where customer_id = 'cccc3333-0000-0000-0000-00000000000b' and domain = 'acme.example';
select pg_temp.check_eq('once it has lapsed for one workspace, another can verify it',
  (select string_agg(status, ',' order by customer_id) from public.sso_domains where domain = 'acme.example'), 'lapsed,verified');

-- ---------------------------------------------------------------- 2. connections
insert into public.sso_connections (customer_id, protocol) values ('cccc3333-0000-0000-0000-00000000000a', 'oidc');
select pg_temp.check_eq('a new connection is off', (select mode from public.sso_connections where customer_id = 'cccc3333-0000-0000-0000-00000000000a'), 'off');
select pg_temp.refused('one provider per workspace', $q$insert into public.sso_connections (customer_id, protocol) values ('cccc3333-0000-0000-0000-00000000000a', 'saml')$q$, '23505');
select pg_temp.refused('OpenID Connect cannot be switched on without issuer, client id and secret',
  $q$update public.sso_connections set mode = 'allowed' where customer_id = 'cccc3333-0000-0000-0000-00000000000a'$q$, '23514');
select pg_temp.refused('an issuer must be https', $q$update public.sso_connections set oidc_issuer = 'http://idp.example' where customer_id = 'cccc3333-0000-0000-0000-00000000000a'$q$, '23514');
update public.sso_connections set oidc_issuer = 'https://idp.example', oidc_client_id = 'abc', oidc_client_secret_sealed = 'sealed:x', mode = 'allowed'
 where customer_id = 'cccc3333-0000-0000-0000-00000000000a';
select pg_temp.check_eq('with all three it can be allowed', (select mode from public.sso_connections where customer_id = 'cccc3333-0000-0000-0000-00000000000a'), 'allowed');
select pg_temp.refused('"required" is refused until a test sign-in has passed',
  $q$update public.sso_connections set mode = 'required' where customer_id = 'cccc3333-0000-0000-0000-00000000000a'$q$, '23514');
update public.sso_connections set tested_at = now(), tested_settings_hash = 'h', mode = 'required' where customer_id = 'cccc3333-0000-0000-0000-00000000000a';
select pg_temp.check_eq('after a test it can be required', (select mode from public.sso_connections where customer_id = 'cccc3333-0000-0000-0000-00000000000a'), 'required');
select pg_temp.refused('SAML cannot be switched on without metadata',
  $q$insert into public.sso_connections (customer_id, protocol, mode) values ('cccc3333-0000-0000-0000-00000000000b', 'saml', 'allowed')$q$, '23514');
select pg_temp.refused('an unknown protocol is refused', $q$insert into public.sso_connections (customer_id, protocol) values ('cccc3333-0000-0000-0000-00000000000b', 'ldap')$q$, '23514');

-- ---------------------------------------------------------------- 3. nobody but the server
select pg_temp.check_eq('the API roles hold no right on any of the three tables',
  (select string_agg(r || ':' || t || ':' || has_table_privilege(r, 'public.' || t, 'select,insert,update,delete')::text, ' ' order by r, t)
     from unnest(array['anon','authenticated']) r, unnest(array['sso_connections','sso_domains','sso_identities']) t),
  'anon:sso_connections:false anon:sso_domains:false anon:sso_identities:false authenticated:sso_connections:false authenticated:sso_domains:false authenticated:sso_identities:false');
select pg_temp.check_eq('row-level security is on for all three, with no policy',
  (select string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || (select count(*) from pg_policy p where p.polrelid = c.oid)::text, ' ' order by c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('sso_connections','sso_domains','sso_identities')),
  'sso_connections:true:0 sso_domains:true:0 sso_identities:true:0');

select pg_temp.check_eq('a signed-in database role cannot make itself a break-glass account (0128)',
  has_column_privilege('authenticated', 'public.profiles', 'sso_break_glass', 'update')::text, 'false');
select pg_temp.check_eq('nobody is a break-glass account unless made one',
  (select column_default || '/' || is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'sso_break_glass'), 'false/NO');

-- removing a workspace removes its SSO setup
delete from public.customers where id = 'cccc3333-0000-0000-0000-00000000000a';
select pg_temp.check_eq('a deleted workspace leaves no domain and no connection behind',
  (select (select count(*) from public.sso_domains where customer_id = 'cccc3333-0000-0000-0000-00000000000a')::text || '/' ||
          (select count(*) from public.sso_connections where customer_id = 'cccc3333-0000-0000-0000-00000000000a')::text), '0/0');
delete from public.customers where id = 'cccc3333-0000-0000-0000-00000000000b';

-- ---------------------------------------------------------------- the rate limit for look-ups made without signing in (0132)
delete from public.request_rate_events where bucket like 'sqltest.%';
select pg_temp.check_eq('the first three requests in a window are allowed',
  (select string_agg(allowed::text, ',') from (select (public.rescript_rate_hit('sqltest.a', 'caller-0001', 60, 3)).allowed from generate_series(1, 3)) t), 'true,true,true');
select pg_temp.check_eq('the fourth is not, and is told how long to wait',
  (select allowed::text || '/' || hits::text || '/' || (retry_after_seconds between 1 and 60)::text from public.rescript_rate_hit('sqltest.a', 'caller-0001', 60, 3)), 'false/4/true');
select pg_temp.check_eq('another caller is not held back by the first',
  (select allowed::text from public.rescript_rate_hit('sqltest.a', 'caller-0002', 60, 3)), 'true');
select pg_temp.check_eq('nor is the same caller on another kind of request',
  (select allowed::text from public.rescript_rate_hit('sqltest.b', 'caller-0001', 60, 3)), 'true');
update public.request_rate_events set at = now() - interval '2 minutes' where bucket = 'sqltest.a' and key_hash = 'caller-0001';
select pg_temp.check_eq('once the window has passed the caller is allowed again',
  (select allowed::text || '/' || hits::text from public.rescript_rate_hit('sqltest.a', 'caller-0001', 60, 3)), 'true/1');
update public.request_rate_events set at = now() - interval '2 hours' where bucket = 'sqltest.b';
select (public.rescript_rate_hit('sqltest.a', 'caller-0003', 60, 3)).allowed as ok \gset tidy_
select pg_temp.check_eq('rows older than an hour are cleared by the next request',
  (select count(*)::text from public.request_rate_events where bucket = 'sqltest.b'), '0');
select pg_temp.check_eq('the API roles can neither read the counters nor call the limiter',
  has_table_privilege('anon', 'public.request_rate_events', 'select')::text || has_table_privilege('authenticated', 'public.request_rate_events', 'insert')::text ||
  has_function_privilege('anon', 'public.rescript_rate_hit(text, text, integer, integer)', 'execute')::text, 'falsefalsefalse');
delete from public.request_rate_events where bucket like 'sqltest.%';

-- ---------------------------------------------------------------- report
\pset format unaligned
\pset tuples_only on
select format('  %s  %s%s', case when ok then ' ok ' else 'FAIL' end, name, case when ok then '' else format('   got %s, want %s', got, want) end) from checks order by n;
select format('%s checks, %s failed', count(*), count(*) filter (where not ok)) from checks;
do $$ declare bad integer; begin select count(*) into bad from checks where not ok; if bad > 0 then raise exception '% assertion(s) failed', bad; end if; end $$;
