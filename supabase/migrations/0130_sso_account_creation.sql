-- 0130 — single sign-on, patch 4: a member's own role in the workspace; accounts created on first sign-in (2026-12-22).
--
-- UNTIL NOW every member of a workspace held the same role on its projects: the workspace's baseline (an editor,
-- unless the workspace changed it). That was acceptable while every member was put there by a person. Patch 4
-- lets a workspace's identity provider create accounts on first sign-in, and "everyone the directory lets in can
-- edit every study" is not a default anyone should get by switching single sign-on on.
--
-- 1. `profiles.workspace_role`: this member's role on the workspace's projects, IN PLACE OF the baseline.
--      null      the workspace's baseline, as before (every existing account: nothing changes for anyone)
--      'none'    nothing by membership; only what is shared with them project by project
--      'viewer' | 'reviewer' | 'editor'
--    An explicit share on a project, a revocation, and ownership all still outrank it, exactly as they outrank
--    the baseline. One function decides project access (`rescript_project_access`); it is the only thing changed.
-- 2. `sso_connections.new_account_role`: what an account created by single sign-on starts with. 'viewer' unless
--    the workspace chooses otherwise; 'baseline' means "like everyone else" (workspace_role null).
-- 3. `rescript_accept_workspace_invitation` clears the role when an account moves to another workspace.
--
-- Re-runnable. Rollback: restore `rescript_project_access` from 0062 and `rescript_accept_workspace_invitation`
-- from 0129, then
--   alter table public.sso_connections drop column if exists new_account_role;
--   alter table public.profiles drop column if exists workspace_role;

alter table public.profiles add column if not exists workspace_role text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_workspace_role_check') then
    alter table public.profiles add constraint profiles_workspace_role_check
      check (workspace_role is null or workspace_role in ('none', 'viewer', 'reviewer', 'editor'));
  end if;
end $$;
comment on column public.profiles.workspace_role is
  'This member''s role on the workspace''s projects, in place of the workspace baseline (0130). Null = the baseline. Set by a workspace or platform administrator, or at creation by single sign-on.';

alter table public.sso_connections add column if not exists new_account_role text not null default 'viewer';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sso_connections_new_account_role_check') then
    alter table public.sso_connections add constraint sso_connections_new_account_role_check
      check (new_account_role in ('none', 'viewer', 'reviewer', 'editor', 'baseline'));
  end if;
end $$;

-- ============================================================ project access: the member's own role first

create or replace function public.rescript_project_access(p_user uuid, p_survey uuid)
returns table (project_role text, role_source text)
language plpgsql stable security definer set search_path = public as $$
declare
  s_owner uuid;
  s_customer uuid;
  u_customer uuid;
  m public.project_members;
  ws_role text;
  u_ws_role text;
begin
  project_role := null; role_source := 'none';
  if p_user is null or p_survey is null then return next; return; end if;

  select sv.owner_id, sv.customer_id into s_owner, s_customer
    from public.surveys sv where sv.id = p_survey;
  if not found then return next; return; end if;

  if s_owner = p_user then
    project_role := 'owner'; role_source := 'owner'; return next; return;
  end if;

  select pm.* into m
    from public.project_members pm
   where pm.survey_id = p_survey and pm.user_id = p_user;
  if m.user_id is not null then
    if m.revoked_at is not null then
      /* removed on purpose: the workspace baseline does not get to undo it */
      role_source := 'revoked'; return next; return;
    end if;
    if m.expires_at is not null and m.expires_at <= now() then
      /* ended on schedule: the same rule — an explicit decision outranks the baseline */
      role_source := 'expired'; return next; return;
    end if;
    project_role := m.role; role_source := 'member'; return next; return;
  end if;

  select pr.customer_id, pr.workspace_role into u_customer, u_ws_role from public.profiles pr where pr.id = p_user;
  if s_customer is not null and u_customer is not null and s_customer = u_customer then
    /*
     * 0130: this member's own role in the workspace, when one is set, stands in place of the workspace's
     * baseline. 'none' is a member who sees only what is shared with them one project at a time. The source
     * stays 'workspace': it is still access that comes from belonging to the workspace, not from a share.
     */
    if u_ws_role = 'none' then return next; return; end if;
    ws_role := coalesce(u_ws_role, public.rescript_workspace_default_role(s_customer));
    if ws_role is not null then
      project_role := ws_role; role_source := 'workspace'; return next; return;
    end if;
  end if;

  return next;
end $$;

-- ============================================================ moving to another workspace clears the role

create or replace function public.rescript_accept_workspace_invitation(p_user uuid, p_token_hash text)
returns table (outcome text, customer_id uuid, workspace_name text)
language plpgsql security definer set search_path = public as $$
declare
  inv public.workspace_invitations%rowtype;
  me public.profiles%rowtype;
  ws_name text;
  owned integer;
begin
  select * into inv from public.workspace_invitations i where i.token_hash = p_token_hash for update;
  if not found or inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at <= now() then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  select * into me from public.profiles p where p.id = p_user for update;
  if not found or me.status <> 'active' then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  select c.name into ws_name from public.customers c where c.id = inv.customer_id;
  if lower(coalesce(me.email, '')) <> inv.email then
    return query select 'wrong_email'::text, null::uuid, null::text; return;
  end if;
  if me.customer_id = inv.customer_id then
    update public.workspace_invitations set accepted_at = now(), accepted_by = p_user where id = inv.id;
    return query select 'already_member'::text, inv.customer_id, ws_name; return;
  end if;
  select count(*) into owned from public.surveys s where s.owner_id = p_user and s.customer_id = me.customer_id;
  if owned > 0 then
    return query select 'owns_projects'::text, inv.customer_id, ws_name; return;
  end if;

  update public.profiles
     set customer_id = inv.customer_id,
         -- an administrator of the workspace left behind is not thereby one of the workspace joined
         workspace_admin = inv.make_admin,
         -- a break-glass account of the old workspace is not one of the new (0128)
         sso_break_glass = false,
         -- nor is a role held in the old workspace one in the new (0130): the new workspace's baseline applies
         workspace_role = null,
         updated_at = now()
   where id = p_user;
  update public.workspace_invitations set accepted_at = now(), accepted_by = p_user where id = inv.id;
  insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
  values (inv.customer_id, p_user, 'workspace.member_joined', 'user', p_user::text,
          jsonb_build_object('via', 'invitation', 'invitationId', inv.id, 'movedFrom', me.customer_id, 'asAdmin', inv.make_admin));
  return query select 'joined'::text, inv.customer_id, ws_name;
end $$;

insert into public.schema_marks (migration, note)
values ('0130', 'profiles.workspace_role (a member''s own role, in place of the baseline); sso_connections.new_account_role; accounts created by single sign-on')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
