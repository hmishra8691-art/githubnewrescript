-- 0131 — single sign-on, patch 5: managing a workspace's members (2026-12-22).
--
-- 1. REMOVING A MEMBER, in one transaction (`rescript_remove_workspace_member`). "Removed" means: no longer in
--    this workspace, and holding nothing in it. The account itself is not deleted and not disabled: it is given
--    an empty workspace of its own, exactly what a person who signs up alone gets, so that an account never
--    exists without a workspace. What the removal takes away:
--      - membership: the workspace's projects, by baseline or by their own role (0130);
--      - every project in this workspace that was shared with them one by one (marked revoked, not deleted);
--      - their role, administrator standing and break-glass standing in this workspace;
--      - every live session, so nothing already open keeps working.
--    It refuses, changing nothing, when:
--      not_member      the account is not in that workspace
--      owns_projects   they own projects in it. Those would be left without their owner; transfer them first.
--      last_admin      they are the workspace's only active administrator
--    Their single sign-on link is kept: their provider id still names the same account, which now belongs to
--    another workspace, so a sign-in through this workspace's provider is refused and no second account is made.
--
-- 2. `sso_connections.create_accounts` now defaults to OFF. Patch 1 created it defaulting to on; the owner does
--    not want accounts made for everyone a directory lets in unless an administrator switches that on. Existing
--    connections are NOT changed by this migration: their setting is theirs.
--
-- Re-runnable. Rollback:
--   drop function if exists public.rescript_remove_workspace_member(uuid, uuid, uuid);
--   alter table public.sso_connections alter column create_accounts set default true;

alter table public.sso_connections alter column create_accounts set default false;

create or replace function public.rescript_remove_workspace_member(p_user uuid, p_workspace uuid, p_by uuid)
returns table (outcome text, owned_projects integer, shares_revoked integer, sessions_ended integer)
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles%rowtype;
  owned integer;
  other_admins integer;
  fresh uuid;
  n_shares integer := 0;
  n_sessions integer := 0;
  s record;
begin
  select * into me from public.profiles p where p.id = p_user for update;
  if not found or me.customer_id is distinct from p_workspace then
    return query select 'not_member'::text, 0, 0, 0; return;
  end if;
  select count(*) into owned from public.surveys sv where sv.owner_id = p_user and sv.customer_id = p_workspace;
  if owned > 0 then
    return query select 'owns_projects'::text, owned, 0, 0; return;
  end if;
  if me.workspace_admin then
    select count(*) into other_admins from public.profiles q
     where q.customer_id = p_workspace and q.id <> p_user and q.workspace_admin and q.status = 'active';
    if other_admins = 0 then
      return query select 'last_admin'::text, 0, 0, 0; return;
    end if;
  end if;

  insert into public.customers (slug, name)
  values ('user-' || substr(md5(p_user::text || clock_timestamp()::text), 1, 10), coalesce(nullif(trim(me.full_name), ''), split_part(coalesce(me.email, 'member'), '@', 1)))
  returning id into fresh;

  update public.project_members pm
     set revoked_at = now(), revoked_by = p_by
   where pm.user_id = p_user and pm.revoked_at is null
     and pm.survey_id in (select sv.id from public.surveys sv where sv.customer_id = p_workspace);
  get diagnostics n_shares = row_count;

  update public.profiles
     set customer_id = fresh,
         -- alone in the new workspace: its administrator, as anyone who founds one is (0129)
         workspace_admin = true,
         workspace_role = null,
         sso_break_glass = false,
         organization = null,
         updated_at = now()
   where id = p_user;

  for s in select us.id from public.user_sessions us where us.user_id = p_user and us.status = 'active' loop
    perform public.rescript_end_session(s.id, 'revoked', p_by);
    n_sessions := n_sessions + 1;
  end loop;

  insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
  values (p_workspace, p_by, 'workspace.member_removed', 'user', p_user::text,
          jsonb_build_object('targetName', me.full_name, 'targetUserCode', me.user_code, 'sharesRevoked', n_shares, 'sessionsEnded', n_sessions, 'wasAdmin', me.workspace_admin));
  return query select 'removed'::text, 0, n_shares, n_sessions;
end $$;
revoke all on function public.rescript_remove_workspace_member(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.rescript_remove_workspace_member(uuid, uuid, uuid) to service_role;

insert into public.schema_marks (migration, note)
values ('0131', 'rescript_remove_workspace_member; sso_connections.create_accounts defaults to off')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
