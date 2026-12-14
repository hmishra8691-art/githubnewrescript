-- 0129 — sign-up no longer joins a workspace by its name; workspace invitations (2026-12-14).
--
-- THE HOLE. Since 0008 the sign-up trigger put a new account into an EXISTING workspace when the "Organization"
-- typed on the sign-up form matched that workspace's name, whatever the case. Sign-up does not verify the e-mail
-- address, and a workspace's baseline role lets its members edit its projects. So anyone who knew or guessed an
-- organisation's name could create an account inside that organisation's workspace and open its studies.
--
-- THE FIX. A name is not proof of anything. A new account now joins an existing workspace in exactly one way: it
-- was INVITED by that workspace, and it proves it by presenting the invitation's token (mailed to the invited
-- address and to nobody else) for that same address. In every other case the account gets a workspace of its
-- own, named after the organisation typed, if any. Two workspaces may now carry the same name; they are different
-- workspaces.
--
-- ALSO: whoever founds a workspace now administers it, and a workspace's only member is made its administrator
-- (section 4), so that every workspace has somebody who can send an invitation.
--
-- WHAT THIS DOES NOT DO. It moves nobody. Accounts that already joined a workspace by name stay where they are:
-- which of them belong there is not something a migration can know. The owner reviews them (Members page).
--
-- Re-runnable. Rollback: restore the function from 0009 (section 4), then
--   drop function if exists public.rescript_accept_workspace_invitation(uuid, text);
--   drop table if exists public.workspace_invitations;

-- ============================================================ 1. invitations to a workspace

create table if not exists public.workspace_invitations (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references public.customers(id) on delete cascade,
  -- lower case; the invitation is for this address and no other
  email         text not null check (email = lower(email) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and char_length(email) <= 320),
  -- the invited person also becomes a workspace administrator (0126)
  make_admin    boolean not null default false,
  -- SHA-256 of the token in the mailed link, in hex. The token itself is stored nowhere.
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  accepted_at   timestamptz,
  accepted_by   uuid references public.profiles(id) on delete set null,
  revoked_at    timestamptz,
  check (accepted_at is null or revoked_at is null)
);
-- one open invitation per address per workspace; sending again replaces the token on the same row
create unique index if not exists workspace_invitations_open_idx
  on public.workspace_invitations (customer_id, email) where accepted_at is null and revoked_at is null;
create index if not exists workspace_invitations_customer_idx on public.workspace_invitations (customer_id, created_at desc);

-- reached only through the application's server (service role), like the single sign-on tables
alter table public.workspace_invitations enable row level security;
revoke all on table public.workspace_invitations from public, anon, authenticated;
grant all on table public.workspace_invitations to service_role;

-- ============================================================ 2. an existing account accepts one

/*
 * Moves an account into the inviting workspace. One statement of truth for every refusal:
 *
 *   invalid         no such invitation, or it was revoked, already used, or has expired
 *   wrong_email     the invitation is for another address
 *   already_member  the account is already in that workspace (the invitation is marked used)
 *   owns_projects   the account owns projects in the workspace it would leave. Those projects belong to that
 *                   workspace and stay there; moving their owner out would strand them, so a person decides
 *                   first (transfer them, or ask the platform's administrator).
 *   joined          moved. The workspace it left is not deleted, even when it is now empty.
 */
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
         updated_at = now()
   where id = p_user;
  update public.workspace_invitations set accepted_at = now(), accepted_by = p_user where id = inv.id;
  insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
  values (inv.customer_id, p_user, 'workspace.member_joined', 'user', p_user::text,
          jsonb_build_object('via', 'invitation', 'invitationId', inv.id, 'movedFrom', me.customer_id, 'asAdmin', inv.make_admin));
  return query select 'joined'::text, inv.customer_id, ws_name;
end $$;
revoke all on function public.rescript_accept_workspace_invitation(uuid, text) from public, anon, authenticated;
grant execute on function public.rescript_accept_workspace_invitation(uuid, text) to service_role;

-- ============================================================ 3. sign-up

/*
 * As 0009's, with one change: the branch that looked an existing workspace up BY NAME is gone. An account joins
 * an existing workspace only with `workspace_invite` in its metadata: the SHA-256 (hex) of an invitation's token,
 * open, unexpired and addressed to this account's own e-mail. Anything else in that field is ignored and the
 * account gets its own workspace, exactly as if it had not been there: a bad token must not fail a sign-up.
 *
 * The very first account on an installation is unchanged (it takes the seeded workspace and is the platform's
 * administrator).
 */
create or replace function public.rescript_on_auth_user_created() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  is_first boolean;
  org_name text;
  cust uuid;
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  invite_hash text := nullif(trim(coalesce(meta->>'workspace_invite', '')), '');
  inv public.workspace_invitations%rowtype;
  invited boolean := false;
begin
  select count(*) = 0 into is_first from public.profiles;
  org_name := nullif(trim(coalesce(meta->>'organization', '')), '');

  if not is_first and invite_hash is not null then
    select * into inv from public.workspace_invitations i
     where i.token_hash = invite_hash and i.email = lower(new.email)
       and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
     for update;
    invited := found;
  end if;

  if is_first then
    select id into cust from public.customers order by created_at limit 1;
    if cust is null then
      insert into public.customers (slug, name)
      values ('default', coalesce(org_name, 'Default Workspace'))
      returning id into cust;
    elsif org_name is not null then
      update public.customers set name = org_name where id = cust;
    end if;
  elsif invited then
    cust := inv.customer_id;
  elsif org_name is not null then
    -- always a NEW workspace, even when one of that name exists: a name proves nothing
    insert into public.customers (slug, name)
    values (
      regexp_replace(lower(org_name), '[^a-z0-9]+', '-', 'g') || '-' || substr(md5(gen_random_uuid()::text), 1, 6),
      org_name
    )
    returning id into cust;
  else
    insert into public.customers (slug, name)
    values (
      'user-' || substr(md5(new.id::text), 1, 10),
      coalesce(nullif(trim(coalesce(meta->>'full_name', '')), ''), split_part(new.email, '@', 1))
    )
    returning id into cust;
  end if;

  insert into public.profiles (id, customer_id, email, full_name, role, user_code, organization, job_title, status, workspace_admin)
  values (
    new.id, cust, lower(new.email),
    coalesce(nullif(trim(coalesce(meta->>'full_name', '')), ''), split_part(new.email, '@', 1)),
    case when is_first then 'platform_admin' else 'programmer' end,
    public.rescript_next_user_code(),
    case when invited then (select c.name from public.customers c where c.id = cust) else org_name end,
    nullif(trim(coalesce(meta->>'job_title', '')), ''),
    'active',
    -- whoever founds a workspace administers it (its members, its security log, its single sign-on): otherwise
    -- a new workspace would have nobody who could invite a colleague. An invited account is one only if invited as one.
    case when invited then inv.make_admin else not is_first end
  )
  on conflict (id) do nothing;

  /* deliberately no survey claiming here: see 0009 */

  insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
  values (cust, new.id, 'user.created', 'user', new.id::text,
          jsonb_build_object('email', lower(new.email), 'first', is_first));

  if invited then
    update public.workspace_invitations set accepted_at = now(), accepted_by = new.id where id = inv.id;
    insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
    values (cust, new.id, 'workspace.member_joined', 'user', new.id::text,
            jsonb_build_object('via', 'invitation', 'invitationId', inv.id, 'newAccount', true, 'asAdmin', inv.make_admin));
  end if;

  return new;
end $$;
revoke all on function public.rescript_on_auth_user_created() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant execute on function public.rescript_on_auth_user_created() to supabase_auth_admin';
    -- the trigger runs as the function's owner (security definer); nothing else is needed for the new table
  end if;
end $$;

-- ============================================================ 4. somebody to send the invitations

/*
 * A workspace with exactly ONE member and no workspace administrator: that member becomes its administrator, so
 * that they can invite. They are alone in it, so this gives them power over nobody. A workspace with several
 * members and no administrator is left as it is: which of them should administer it is a person's decision
 * (Administration, "Make workspace admin").
 */
update public.profiles p
   set workspace_admin = true, updated_at = now()
 where p.status = 'active' and p.workspace_admin = false and p.customer_id is not null
   and (select count(*) from public.profiles q where q.customer_id = p.customer_id) = 1;

-- ============================================================ 5. the mail kind for a workspace invitation
do $$
declare
  def text;
  kinds text[];
begin
  if to_regclass('public.mail_deliveries') is null then return; end if;
  select pg_get_constraintdef(c.oid) into def
    from pg_constraint c where c.conrelid = 'public.mail_deliveries'::regclass and c.conname = 'mail_deliveries_kind_check';
  select array_agg(distinct k order by k) into kinds from (
    select (regexp_matches(coalesce(def, ''), '''([a-z_]+)''', 'g'))[1] as k
    union select trim(x) from unnest(string_to_array(coalesce(substring(def from '\{([^}]*)\}'), ''), ',')) as x
    union select distinct kind from public.mail_deliveries
    union select 'workspace_invitation'
  ) x where k is not null and k <> '';
  execute 'alter table public.mail_deliveries drop constraint if exists mail_deliveries_kind_check';
  execute format('alter table public.mail_deliveries add constraint mail_deliveries_kind_check check (kind = any (%L::text[]))', kinds);
end $$;

insert into public.schema_marks (migration, note)
values ('0129', 'sign-up joins a workspace only by invitation; workspace_invitations; rescript_accept_workspace_invitation')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
