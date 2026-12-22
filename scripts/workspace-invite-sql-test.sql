-- ============================================================================
-- SIGN-UP, WORKSPACE INVITATIONS (0129) A MEMBER'S OWN ROLE (0130) REMOVING A MEMBER (0131) AND PROVING AN ADDRESS (0133) — proved against a real Postgres.
-- ============================================================================
--   psql -d <a database with every migration applied> -v ON_ERROR_STOP=1 -f scripts/workspace-invite-sql-test.sql
--
-- What must hold whatever the application does: typing an organisation's name at sign-up never puts an account
-- into that organisation's workspace; an invitation does, and only for the address it was sent to, once, while
-- it is open; an existing account is moved only when that strands nothing. Everything here happens in one
-- transaction that is rolled back, so the database is left as it was. Run by the `migrations` job of verify.yml.

\set ON_ERROR_STOP on
set client_min_messages = warning;

begin;
create temporary table checks (n serial, name text, ok boolean, got text, want text) on commit drop;
create or replace function pg_temp.check_eq(p_name text, p_got text, p_want text) returns void
language plpgsql as $$
begin
  insert into checks (name, ok, got, want) values (p_name, p_got is not distinct from p_want, coalesce(p_got,'<null>'), coalesce(p_want,'<null>'));
end $$;
create or replace function pg_temp.signup(p_email text, p_meta jsonb) returns uuid
language sql as $$ insert into auth.users (email, raw_user_meta_data) values (p_email, p_meta) returning id $$;
create or replace function pg_temp.ws(p_user uuid) returns uuid language sql as $$ select customer_id from public.profiles where id = p_user $$;
create or replace function pg_temp.h(p_token text) returns text language sql as $$ select encode(sha256(convert_to(p_token, 'utf8')), 'hex') $$;

-- so that nobody below is "the first account on the installation", which is a different rule
select pg_temp.signup('first@wsinv.example', '{"full_name":"First"}') \gset first_
select pg_temp.signup('owner@acme-research.example', '{"full_name":"Olivia Owner","organization":"Acme Research"}') as id \gset owner_
select pg_temp.ws(:'owner_id') as id \gset acme_

-- ---------------------------------------------------------------- 1. the hole
select pg_temp.signup('stranger@elsewhere.example', '{"full_name":"A Stranger","organization":"Acme Research"}') as id \gset stranger_
select pg_temp.check_eq('typing an existing organisation''s name does NOT join its workspace',
  (pg_temp.ws(:'stranger_id') = :'acme_id')::text, 'false');
select pg_temp.signup('stranger2@elsewhere.example', '{"full_name":"Another","organization":"  ACME research "}') as id \gset stranger2_
select pg_temp.check_eq('whatever the case or spacing',
  (pg_temp.ws(:'stranger2_id') in (:'acme_id', pg_temp.ws(:'stranger_id')))::text, 'false');
select pg_temp.check_eq('each gets a workspace of their own, carrying the name they typed',
  (select name from public.customers where id = pg_temp.ws(:'stranger_id')), 'Acme Research');
select pg_temp.check_eq('whoever founds a workspace administers it, and is not a platform administrator',
  (select workspace_admin::text || '/' || role from public.profiles where id = :'stranger_id'), 'true/programmer');
select pg_temp.check_eq('the workspace they named still has one member',
  (select count(*)::text from public.profiles where customer_id = :'acme_id'), '1');
select pg_temp.check_eq('an account with no organisation still gets its own workspace',
  (pg_temp.ws(pg_temp.signup('solo@wsinv.example', '{"full_name":"Solo"}')) is not null)::text, 'true');

-- ---------------------------------------------------------------- 2. a new account, invited
insert into public.workspace_invitations (customer_id, email, token_hash, invited_by, expires_at) values
  (:'acme_id', 'newhire@acme-research.example', pg_temp.h('token-newhire'), :'owner_id', now() + interval '7 days');
select pg_temp.signup('impostor@elsewhere.example', jsonb_build_object('full_name', 'Impostor', 'workspace_invite', pg_temp.h('token-newhire'))) as id \gset impostor_
select pg_temp.check_eq('an invitation''s token presented by ANOTHER address joins nothing',
  (pg_temp.ws(:'impostor_id') = :'acme_id')::text, 'false');
select pg_temp.check_eq('and does not use the invitation up',
  (select (accepted_at is null)::text from public.workspace_invitations where token_hash = pg_temp.h('token-newhire')), 'true');
select pg_temp.signup('nobody@wsinv.example', jsonb_build_object('full_name', 'Nobody', 'workspace_invite', 'not-a-hash')) as id \gset nobody_
select pg_temp.check_eq('a made-up token does not fail the sign-up: the account gets its own workspace',
  (pg_temp.ws(:'nobody_id') is not null and pg_temp.ws(:'nobody_id') <> :'acme_id')::text, 'true');

select pg_temp.signup('NewHire@Acme-Research.example', jsonb_build_object('full_name', 'Nina Newhire', 'organization', 'Something Else', 'workspace_invite', pg_temp.h('token-newhire'))) as id \gset newhire_
select pg_temp.check_eq('the invited address with the token joins the inviting workspace',
  (pg_temp.ws(:'newhire_id') = :'acme_id')::text, 'true');
select pg_temp.check_eq('as an ordinary member, with the workspace''s name as their organisation',
  (select role || '/' || workspace_admin::text || '/' || organization from public.profiles where id = :'newhire_id'), 'programmer/false/Acme Research');
select pg_temp.check_eq('the invitation is used, and says by whom',
  (select (accepted_at is not null and accepted_by = :'newhire_id')::text from public.workspace_invitations where token_hash = pg_temp.h('token-newhire')), 'true');
select pg_temp.check_eq('the security log has the joining, in the inviting workspace',
  (select count(*)::text from public.audit_logs where action = 'workspace.member_joined' and customer_id = :'acme_id' and user_id = :'newhire_id'), '1');
select pg_temp.check_eq('no extra workspace was made for them',
  (select count(*)::text from public.customers where name = 'Something Else'), '0');

-- a used, a revoked and an expired invitation
insert into public.workspace_invitations (customer_id, email, token_hash, expires_at, revoked_at) values
  (:'acme_id', 'revoked@acme-research.example', pg_temp.h('token-revoked'), now() + interval '7 days', now());
insert into public.workspace_invitations (customer_id, email, token_hash, created_at, expires_at) values
  (:'acme_id', 'late@acme-research.example', pg_temp.h('token-late'), now() - interval '9 days', now() - interval '2 days');
select pg_temp.check_eq('a revoked invitation joins nothing',
  (pg_temp.ws(pg_temp.signup('revoked@acme-research.example', jsonb_build_object('workspace_invite', pg_temp.h('token-revoked')))) = :'acme_id')::text, 'false');
select pg_temp.check_eq('an expired invitation joins nothing',
  (pg_temp.ws(pg_temp.signup('late@acme-research.example', jsonb_build_object('workspace_invite', pg_temp.h('token-late')))) = :'acme_id')::text, 'false');

-- invited as an administrator
insert into public.workspace_invitations (customer_id, email, make_admin, token_hash, expires_at) values
  (:'acme_id', 'lead@acme-research.example', true, pg_temp.h('token-lead'), now() + interval '7 days');
select pg_temp.signup('lead@acme-research.example', jsonb_build_object('full_name', 'Lena Lead', 'workspace_invite', pg_temp.h('token-lead'))) as id \gset lead_
select pg_temp.check_eq('invited as a workspace administrator: is one, and is not a platform administrator',
  (select workspace_admin::text || '/' || role from public.profiles where id = :'lead_id'), 'true/programmer');

-- ---------------------------------------------------------------- 3. an existing account, invited
select pg_temp.signup('freelancer@studio.example', '{"full_name":"Fred Freelancer"}') as id \gset fred_
select pg_temp.ws(:'fred_id') as id \gset fredws_
update public.profiles set workspace_admin = true, sso_break_glass = true where id = :'fred_id';
insert into public.workspace_invitations (customer_id, email, token_hash, expires_at) values
  (:'acme_id', 'freelancer@studio.example', pg_temp.h('token-fred'), now() + interval '7 days');

select pg_temp.check_eq('someone else holding the link cannot use it',
  (select outcome from public.rescript_accept_workspace_invitation(:'stranger_id', pg_temp.h('token-fred'))), 'wrong_email');
select pg_temp.check_eq('an unknown token is simply invalid',
  (select outcome from public.rescript_accept_workspace_invitation(:'fred_id', pg_temp.h('no-such-token'))), 'invalid');

insert into public.surveys (customer_id, code, title, owner_id, created_by) values (:'fredws_id', 'WSINV1', 'Fred''s study', :'fred_id', :'fred_id');
select pg_temp.check_eq('an account that owns projects where it is now is not moved: they would be stranded',
  (select outcome from public.rescript_accept_workspace_invitation(:'fred_id', pg_temp.h('token-fred'))), 'owns_projects');
select pg_temp.check_eq('and nothing changed: same workspace, invitation still open',
  (select (pg_temp.ws(:'fred_id') = :'fredws_id')::text || '/' || (select (accepted_at is null)::text from public.workspace_invitations where token_hash = pg_temp.h('token-fred'))), 'true/true');
delete from public.surveys where code = 'WSINV1' and customer_id = :'fredws_id';

select pg_temp.check_eq('with nothing to strand, the account moves',
  (select outcome || '/' || workspace_name from public.rescript_accept_workspace_invitation(:'fred_id', pg_temp.h('token-fred'))), 'joined/Acme Research');
select pg_temp.check_eq('into the inviting workspace, leaving its administrator and break-glass standing behind',
  (select (customer_id = :'acme_id')::text || '/' || workspace_admin::text || '/' || sso_break_glass::text from public.profiles where id = :'fred_id'), 'true/false/false');
select pg_temp.check_eq('the workspace it left still exists',
  (select count(*)::text from public.customers where id = :'fredws_id'), '1');
select pg_temp.check_eq('the move is in the security log, with where from',
  (select (detail->>'movedFrom' = :'fredws_id')::text from public.audit_logs where action = 'workspace.member_joined' and user_id = :'fred_id'), 'true');
select pg_temp.check_eq('the link works once',
  (select outcome from public.rescript_accept_workspace_invitation(:'fred_id', pg_temp.h('token-fred'))), 'invalid');

insert into public.workspace_invitations (customer_id, email, token_hash, expires_at) values
  (:'acme_id', 'owner@acme-research.example', pg_temp.h('token-owner'), now() + interval '7 days');
select pg_temp.check_eq('someone already in the workspace is told so',
  (select outcome from public.rescript_accept_workspace_invitation(:'owner_id', pg_temp.h('token-owner'))), 'already_member');
select pg_temp.check_eq('and the invitation is closed',
  (select (accepted_at is not null)::text from public.workspace_invitations where token_hash = pg_temp.h('token-owner')), 'true');

-- ---------------------------------------------------------------- 4. the table
do $$ begin
  begin
    insert into public.workspace_invitations (customer_id, email, token_hash, expires_at)
    select customer_id, 'lead2@acme-research.example', encode(sha256('a'::bytea), 'hex'), now() + interval '1 day' from public.profiles where email = 'owner@acme-research.example';
    insert into public.workspace_invitations (customer_id, email, token_hash, expires_at)
    select customer_id, 'lead2@acme-research.example', encode(sha256('b'::bytea), 'hex'), now() + interval '1 day' from public.profiles where email = 'owner@acme-research.example';
    perform pg_temp.check_eq('one open invitation per address per workspace', 'not refused', '23505');
  exception when unique_violation then perform pg_temp.check_eq('one open invitation per address per workspace', '23505', '23505');
  end;
end $$;
select pg_temp.check_eq('the API roles can read no invitation and run neither function',
  has_table_privilege('anon', 'public.workspace_invitations', 'select')::text || has_table_privilege('authenticated', 'public.workspace_invitations', 'select')::text ||
  has_function_privilege('authenticated', 'public.rescript_accept_workspace_invitation(uuid, text)', 'execute')::text ||
  has_function_privilege('anon', 'public.rescript_on_auth_user_created()', 'execute')::text, 'falsefalsefalsefalse');
select pg_temp.check_eq('row-level security is on', (select relrowsecurity::text from pg_class where oid = 'public.workspace_invitations'::regclass), 'true');

-- ---------------------------------------------------------------- 5. a member's own role in the workspace (0130)
-- Acme has a project of Olivia's. Nina joined by invitation and holds the workspace's baseline.
insert into public.surveys (customer_id, code, title, owner_id, created_by) values (:'acme_id', 'WSROLE1', 'Acme tracker', :'owner_id', :'owner_id') returning id as id \gset survey_
select public.rescript_workspace_default_role(:'acme_id') as role \gset baseline_
select pg_temp.check_eq('a member with no role of their own holds the workspace''s baseline, as before',
  (select project_role || '/' || role_source from public.rescript_project_access(:'newhire_id', :'survey_id')), :'baseline_role' || '/workspace');
update public.profiles set workspace_role = 'viewer' where id = :'newhire_id';
select pg_temp.check_eq('a member whose own role is viewer is a viewer, whatever the baseline',
  (select project_role || '/' || role_source from public.rescript_project_access(:'newhire_id', :'survey_id')), 'viewer/workspace');
select pg_temp.check_eq('and the project list agrees',
  (select my_role from public.rescript_my_projects(:'newhire_id') where code = 'WSROLE1'), 'viewer');
update public.profiles set workspace_role = 'none' where id = :'newhire_id';
select pg_temp.check_eq('a member whose own role is none has no role on the workspace''s projects',
  (select coalesce(project_role, '<null>') || '/' || role_source from public.rescript_project_access(:'newhire_id', :'survey_id')), '<null>/none');
select pg_temp.check_eq('and does not see them listed',
  (select count(*)::text from public.rescript_my_projects(:'newhire_id') where code = 'WSROLE1'), '0');
insert into public.project_members (survey_id, user_id, role) values (:'survey_id', :'newhire_id', 'editor');
select pg_temp.check_eq('a project shared with them outranks their workspace role',
  (select project_role || '/' || role_source from public.rescript_project_access(:'newhire_id', :'survey_id')), 'editor/member');
update public.profiles set workspace_role = 'none' where id = :'owner_id';
select pg_temp.check_eq('an owner stays the owner of their own project',
  (select project_role || '/' || role_source from public.rescript_project_access(:'owner_id', :'survey_id')), 'owner/owner');
update public.profiles set workspace_role = null where id = :'owner_id';
select pg_temp.check_eq('a role in one workspace gives nothing in another',
  (select coalesce(project_role, '<null>') from public.rescript_project_access(:'stranger_id', :'survey_id')), '<null>');
do $$ begin
  begin update public.profiles set workspace_role = 'owner' where email = 'newhire@acme-research.example'; perform pg_temp.check_eq('owner is not a role a member can be given', 'not refused', '23514');
  exception when check_violation then perform pg_temp.check_eq('owner is not a role a member can be given', '23514', '23514'); end;
end $$;
select pg_temp.check_eq('a signed-in database role cannot give itself a role',
  has_column_privilege('authenticated', 'public.profiles', 'workspace_role', 'update')::text, 'false');

-- moving to another workspace clears it
select pg_temp.signup('mover@studio.example', '{"full_name":"Mia Mover"}') as id \gset mover_
update public.profiles set workspace_role = 'editor' where id = :'mover_id';
insert into public.workspace_invitations (customer_id, email, token_hash, expires_at) values (:'acme_id', 'mover@studio.example', pg_temp.h('token-mover'), now() + interval '7 days');
select pg_temp.check_eq('an account that moves workspace',
  (select outcome from public.rescript_accept_workspace_invitation(:'mover_id', pg_temp.h('token-mover'))), 'joined');
select pg_temp.check_eq('leaves its old role behind and holds the new workspace''s baseline',
  (select coalesce(workspace_role, '<null>') from public.profiles where id = :'mover_id'), '<null>');
select pg_temp.check_eq('an account created by single sign-on starts as a viewer unless the workspace says otherwise',
  (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'sso_connections' and column_name = 'new_account_role'), $q$'viewer'::text$q$);

-- ---------------------------------------------------------------- 6. an account created by single sign-on (patch 4)
-- What lib/sso/provision.ts does, in the database's terms: an invitation of its own, five minutes long, named in
-- the new account's metadata; then the role the workspace chose for new accounts.
insert into public.workspace_invitations (customer_id, email, token_hash, make_admin, expires_at) values
  (:'acme_id', 'directory.user@acme-research.example', pg_temp.h('made-by-sso'), false, now() + interval '5 minutes');
select pg_temp.signup('directory.user@acme-research.example', jsonb_build_object('full_name', 'Dana Directory', 'workspace_invite', pg_temp.h('made-by-sso'), 'created_by', 'sso')) as id \gset jit_
update public.profiles set workspace_role = 'viewer' where id = :'jit_id';
select pg_temp.check_eq('the new account is in the workspace, an ordinary member, not an administrator of anything',
  (select (customer_id = :'acme_id')::text || '/' || role || '/' || workspace_admin::text || '/' || sso_break_glass::text from public.profiles where id = :'jit_id'), 'true/programmer/false/false');
select pg_temp.check_eq('and can open the workspace''s projects as a viewer, not as the baseline',
  (select project_role || '/' || role_source from public.rescript_project_access(:'jit_id', :'survey_id')), 'viewer/workspace');
select pg_temp.check_eq('no workspace of its own was made for it',
  (select count(*)::text from public.customers where name = 'Dana Directory'), '0');
select pg_temp.check_eq('the invitation it came in by is used and cannot bring anyone else in',
  (select (accepted_by = :'jit_id')::text from public.workspace_invitations where token_hash = pg_temp.h('made-by-sso')), 'true');

-- ---------------------------------------------------------------- 7. removing a member (0131)
-- Acme now has: Olivia (founder, administrator), Nina, Lena (administrator), Fred, Mia, Dana.
select pg_temp.check_eq('someone who is not in the workspace cannot be removed from it',
  (select outcome from public.rescript_remove_workspace_member(:'stranger_id', :'acme_id', :'owner_id')), 'not_member');
select pg_temp.check_eq('a member who owns projects here is not removed: they would be left without their owner',
  (select outcome || '/' || owned_projects::text from public.rescript_remove_workspace_member(:'owner_id', :'acme_id', :'lead_id')), 'owns_projects/1');
select pg_temp.check_eq('and nothing changed for them',
  (select (customer_id = :'acme_id')::text || '/' || workspace_admin::text from public.profiles where id = :'owner_id'), 'true/true');

-- Nina holds a project shared with her one by one (section 5) and has a live session
insert into public.user_sessions (user_id, status, last_seen_at) values (:'newhire_id', 'active', now());
select pg_temp.check_eq('a member is removed',
  (select outcome || '/' || shares_revoked::text || '/' || sessions_ended::text from public.rescript_remove_workspace_member(:'newhire_id', :'acme_id', :'owner_id')), 'removed/1/1');
select pg_temp.check_eq('they are in a workspace of their own, with no role, administrator or break-glass standing carried over',
  (select (customer_id <> :'acme_id')::text || '/' || coalesce(workspace_role, '<null>') || '/' || sso_break_glass::text || '/' || status from public.profiles where id = :'newhire_id'), 'true/<null>/false/active');
select pg_temp.check_eq('that workspace is new and holds only them',
  (select count(*)::text from public.profiles where customer_id = pg_temp.ws(:'newhire_id')), '1');
select pg_temp.check_eq('the project that was shared with them is no longer theirs',
  (select coalesce(project_role, '<null>') || '/' || role_source from public.rescript_project_access(:'newhire_id', :'survey_id')), '<null>/revoked');
select pg_temp.check_eq('and they see none of the workspace''s projects',
  (select count(*)::text from public.rescript_my_projects(:'newhire_id')), '0');
select pg_temp.check_eq('their sessions are ended',
  (select count(*)::text from public.user_sessions where user_id = :'newhire_id' and status = 'active'), '0');
select pg_temp.check_eq('the removal is in the workspace''s security log, by whom',
  (select (user_id = :'owner_id')::text || '/' || (detail->>'sharesRevoked') from public.audit_logs where action = 'workspace.member_removed' and customer_id = :'acme_id' and entity_id = :'newhire_id'), 'true/1');
select pg_temp.check_eq('removing them twice does nothing',
  (select outcome from public.rescript_remove_workspace_member(:'newhire_id', :'acme_id', :'owner_id')), 'not_member');

-- the last administrator
select pg_temp.check_eq('one of two administrators can be removed',
  (select outcome from public.rescript_remove_workspace_member(:'lead_id', :'acme_id', :'owner_id')), 'removed');
delete from public.surveys where code = 'WSROLE1' and customer_id = :'acme_id';
select pg_temp.check_eq('the only administrator left cannot be',
  (select outcome from public.rescript_remove_workspace_member(:'owner_id', :'acme_id', :'first_signup')), 'last_admin');
update public.profiles set status = 'disabled', workspace_admin = true where id = :'fred_id';
select pg_temp.check_eq('a disabled administrator does not count as another administrator',
  (select outcome from public.rescript_remove_workspace_member(:'owner_id', :'acme_id', :'first_signup')), 'last_admin');
select pg_temp.check_eq('the API roles cannot run the removal',
  has_function_privilege('authenticated', 'public.rescript_remove_workspace_member(uuid, uuid, uuid)', 'execute')::text || has_function_privilege('anon', 'public.rescript_remove_workspace_member(uuid, uuid, uuid)', 'execute')::text, 'falsefalse');
select pg_temp.check_eq('a new connection does not create accounts unless switched on',
  (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'sso_connections' and column_name = 'create_accounts'), 'false');

-- ---------------------------------------------------------------- 8. proving the e-mail address (0133)
select pg_temp.signup('unproved@wsinv.example', '{"full_name":"Una Unproved","email_verification":"required"}') as id \gset pend_
select pg_temp.check_eq('a sign-up that asks for it creates an account that cannot be used yet',
  (select status from public.profiles where id = :'pend_id'), 'pending');
select pg_temp.signup('asbefore@wsinv.example', '{"full_name":"As Before"}') as id \gset asb_
select pg_temp.check_eq('a sign-up that does not ask is active at once, as before',
  (select status from public.profiles where id = :'asb_id'), 'active');
insert into public.workspace_invitations (customer_id, email, token_hash, expires_at) values (:'acme_id', 'invited2@acme-research.example', pg_temp.h('token-invited2'), now() + interval '7 days');
select pg_temp.signup('invited2@acme-research.example', jsonb_build_object('email_verification', 'required', 'workspace_invite', pg_temp.h('token-invited2'))) as id \gset inv2_
select pg_temp.check_eq('an invited account is active even when verification is asked for: the invitation''s token is the proof',
  (select status || '/' || (customer_id = :'acme_id')::text from public.profiles where id = :'inv2_id'), 'active/true');
select pg_temp.check_eq('the security log says the new account is waiting to be verified',
  (select detail->>'awaitingVerification' from public.audit_logs where action = 'user.created' and user_id = :'pend_id'), 'true');

insert into public.email_verifications (user_id, token_hash, expires_at) values
  (:'pend_id', pg_temp.h('verify-old'), now() - interval '1 minute'),
  (:'pend_id', pg_temp.h('verify-good'), now() + interval '1 day'),
  (:'pend_id', pg_temp.h('verify-other'), now() + interval '1 day');
select pg_temp.check_eq('an unknown link proves nothing',
  (select outcome from public.rescript_verify_email(pg_temp.h('no-such-link'))), 'invalid');
select pg_temp.check_eq('nor does one that is out of time',
  (select outcome from public.rescript_verify_email(pg_temp.h('verify-old'))), 'invalid');
select pg_temp.check_eq('and the account is still pending',
  (select status from public.profiles where id = :'pend_id'), 'pending');
select pg_temp.check_eq('a good link proves the address',
  (select outcome || '/' || email from public.rescript_verify_email(pg_temp.h('verify-good'))), 'verified/unproved@wsinv.example');
select pg_temp.check_eq('and the account is active',
  (select status from public.profiles where id = :'pend_id'), 'active');
select pg_temp.check_eq('every other link for the account is closed with it',
  (select count(*)::text from public.email_verifications where user_id = :'pend_id' and used_at is null and expires_at > now()), '0');
select pg_temp.check_eq('opening the same link again says so and changes nothing',
  (select outcome from public.rescript_verify_email(pg_temp.h('verify-good'))), 'already');
select pg_temp.check_eq('the proof is in the security log, once',
  (select count(*)::text from public.audit_logs where action = 'user.email_verified' and user_id = :'pend_id'), '1');

-- a link never re-enables an account an administrator disabled
select pg_temp.signup('blocked@wsinv.example', '{"email_verification":"required"}') as id \gset blk_
insert into public.email_verifications (user_id, token_hash, expires_at) values (:'blk_id', pg_temp.h('verify-blocked'), now() + interval '1 day');
update public.profiles set status = 'disabled' where id = :'blk_id';
select pg_temp.check_eq('a link does not make a DISABLED account active',
  (select outcome from public.rescript_verify_email(pg_temp.h('verify-blocked'))) || '/' || (select status from public.profiles where id = :'blk_id'), 'invalid/disabled');
do $$ begin
  begin update public.profiles set status = 'verified' where email = 'blocked@wsinv.example'; perform pg_temp.check_eq('an account has one of three statuses', 'not refused', '23514');
  exception when check_violation then perform pg_temp.check_eq('an account has one of three statuses', '23514', '23514'); end;
end $$;
select pg_temp.check_eq('the API roles can read no link and cannot verify',
  has_table_privilege('authenticated', 'public.email_verifications', 'select')::text || has_function_privilege('anon', 'public.rescript_verify_email(text)', 'execute')::text, 'falsefalse');

-- ---------------------------------------------------------------- report
\pset format unaligned
\pset tuples_only on
select format('  %s  %s%s', case when ok then ' ok ' else 'FAIL' end, name, case when ok then '' else format('   got %s, want %s', got, want) end) from checks order by n;
select format('%s checks, %s failed', count(*), count(*) filter (where not ok)) from checks;
select (count(*) filter (where not ok)) > 0 as failed from checks \gset
rollback;
\if :failed
  do $$ begin raise exception 'assertions failed'; end $$;
\endif
