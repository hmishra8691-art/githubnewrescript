-- 0133 — sign-up proves the e-mail address before the account can be used (2026-12-22).
--
-- UNTIL NOW an account was usable the moment the sign-up form was sent. Nothing checked that the person owned the
-- address, so an account could be made in anyone's name, as often as anyone liked. Since 0129 such an account
-- reaches nobody's data (it gets a workspace of its own), but it can still pose as a real person to whoever is
-- later asked to share a project with "that address", and it holds the address so its real owner cannot sign up.
--
-- NOW. A sign-up that asks for it (`email_verification: "required"` in its metadata; the application asks on
-- production, where mail is delivered) creates the account as 'pending'. A pending account cannot sign in. A link
-- is mailed to the address; opening it proves the address and makes the account 'active'
-- (`rescript_verify_email`). Not asked of: the first account on an installation, and an account that arrives by
-- an invitation (0129) or single sign-on (0130), where the mailed token or the identity provider is the proof.
--
-- A pending account that is never verified does not hold its address: the application removes it when the same
-- address signs up again, is invited, or arrives by single sign-on. It never signed in and owns nothing.
--
-- `pending` is a third account status beside 'active' and 'disabled'. Everything that checks an account checks
-- for 'active', so a pending account is refused everywhere a disabled one is.
--
-- Re-runnable. Rollback: restore `rescript_on_auth_user_created` from 0129, then
--   update public.profiles set status = 'active' where status = 'pending';
--   alter table public.profiles drop constraint profiles_status_check;
--   alter table public.profiles add constraint profiles_status_check check (status in ('active', 'disabled'));
--   drop function if exists public.rescript_verify_email(text);
--   drop table if exists public.email_verifications;

alter table public.profiles drop constraint if exists profiles_status_check;
alter table public.profiles add constraint profiles_status_check check (status in ('active', 'disabled', 'pending'));

create table if not exists public.email_verifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  -- SHA-256 of the token in the mailed link, in hex. The token itself is stored nowhere.
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  requested_ip_hash text
);
create index if not exists email_verifications_user_idx on public.email_verifications (user_id, created_at desc);

alter table public.email_verifications enable row level security;
revoke all on table public.email_verifications from public, anon, authenticated;
grant all on table public.email_verifications to service_role;

/*
 * Opening the link. One answer for every link that is not good (unknown, used, out of time): the difference is
 * only useful to someone trying tokens.
 *   verified   the address is proved and the account is now active
 *   already    the account was already active (the link was opened twice, or an administrator enabled it)
 *   invalid    anything else. A DISABLED account is never made active by a link: disabling is a decision, and an
 *              old e-mail must not undo it.
 */
create or replace function public.rescript_verify_email(p_token_hash text)
returns table (outcome text, user_id uuid, email text)
language plpgsql security definer set search_path = public as $$
declare
  v public.email_verifications%rowtype;
  me public.profiles%rowtype;
begin
  select * into v from public.email_verifications e where e.token_hash = p_token_hash for update;
  if not found or v.expires_at <= now() then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  select * into me from public.profiles p where p.id = v.user_id for update;
  if not found or me.status = 'disabled' then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  if me.status = 'active' then
    update public.email_verifications set used_at = coalesce(used_at, now()) where id = v.id;
    return query select 'already'::text, me.id, me.email; return;
  end if;
  if v.used_at is not null then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  update public.profiles set status = 'active', updated_at = now() where id = me.id and status = 'pending';
  -- this link, and every other one still open for the account
  update public.email_verifications e set used_at = now() where e.user_id = me.id and e.used_at is null;
  insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
  values (me.customer_id, me.id, 'user.email_verified', 'user', me.id::text, jsonb_build_object('email', me.email));
  return query select 'verified'::text, me.id, me.email;
end $$;
revoke all on function public.rescript_verify_email(text) from public, anon, authenticated;
grant execute on function public.rescript_verify_email(text) to service_role;

-- ============================================================ sign-up: pending until the address is proved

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
  -- 0133: the sign-up asked for the address to be proved before the account can be used
  must_verify boolean := coalesce(meta->>'email_verification', '') = 'required';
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
    -- 0133: an account whose address is not yet proved cannot sign in. Never the first account (there would be
    -- nobody to let it in), and never an invited one: the invitation's token, mailed to that address, is the proof.
    case when must_verify and not is_first and not invited then 'pending' else 'active' end,
    -- whoever founds a workspace administers it (its members, its security log, its single sign-on): otherwise
    -- a new workspace would have nobody who could invite a colleague. An invited account is one only if invited as one.
    case when invited then inv.make_admin else not is_first end
  )
  on conflict (id) do nothing;

  /* deliberately no survey claiming here: see 0009 */

  insert into public.audit_logs (customer_id, user_id, action, entity, entity_id, detail)
  values (cust, new.id, 'user.created', 'user', new.id::text,
          jsonb_build_object('email', lower(new.email), 'first', is_first)
            || case when must_verify and not is_first and not invited then jsonb_build_object('awaitingVerification', true) else '{}'::jsonb end);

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
  end if;
end $$;

-- ============================================================ the mail kind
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
    union select 'email_verification'
  ) x where k is not null and k <> '';
  execute 'alter table public.mail_deliveries drop constraint if exists mail_deliveries_kind_check';
  execute format('alter table public.mail_deliveries add constraint mail_deliveries_kind_check check (kind = any (%L::text[]))', kinds);
end $$;

insert into public.schema_marks (migration, note)
values ('0133', 'profiles.status may be pending; email_verifications; rescript_verify_email; sign-up creates a pending account when asked to')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
