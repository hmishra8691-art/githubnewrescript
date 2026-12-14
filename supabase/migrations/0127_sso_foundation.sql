-- 0127 — single sign-on, the foundation (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 1 of 6).
--
-- Three tables and nothing that signs anyone in yet:
--
--   sso_domains      which workspace has proved it owns which e-mail domain (a DNS TXT record), and whether the
--                    proof still stands. A domain is VERIFIED for one workspace at a time.
--   sso_connections  a workspace's identity provider: OpenID Connect or SAML, and whether SSO is off, allowed
--                    beside passwords, or required. One per workspace.
--   sso_identities   which provider user is which ResLens account, by the provider's own stable id, so a person
--                    whose e-mail changes at the provider keeps their account.
--
-- All three are read and written by the server only (service role): row-level security is on with no policy, and
-- the API roles have no grant. The provider's client secret is stored sealed by the application
-- (INTEGRATIONS_SECRET_KEY), never in clear; this file cannot enforce that, the application code does.
--
-- Re-runnable. Rollback at the foot.

-- ============================================================ 1. domains

create table if not exists public.sso_domains (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references public.customers(id) on delete cascade,
  -- lower case, ASCII (an internationalised name is stored in its xn-- form), no trailing dot
  domain           text not null check (domain = lower(domain) and domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' and char_length(domain) <= 253),
  -- the value the workspace puts in its DNS; not a secret (it is public once published), only unguessable
  token            text not null check (char_length(token) between 32 and 128),
  -- pending: claimed, not yet proved. verified: the record was read. lapsed: it was verified and the record has
  -- been missing for longer than the grace period; SSO no longer trusts it.
  status           text not null default 'pending' check (status in ('pending', 'verified', 'lapsed')),
  verified_at      timestamptz,
  last_checked_at  timestamptz,
  -- when a check first failed for a verified domain; cleared by the next check that succeeds
  failing_since    timestamptz,
  last_error       text check (last_error is null or char_length(last_error) <= 300),
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (customer_id, domain),
  check ((status = 'pending') = (verified_at is null))
);

-- one workspace at a time holds a domain as verified. Two may have it pending: the one that proves it wins, and
-- the other's claim then fails at this index.
create unique index if not exists sso_domains_verified_once on public.sso_domains (domain) where status = 'verified';
create index if not exists sso_domains_due_idx on public.sso_domains (last_checked_at nulls first) where status in ('pending', 'verified');

comment on table public.sso_domains is
  'E-mail domains a workspace has claimed for single sign-on, and whether the DNS proof stands (0127). Service role only.';

-- ============================================================ 2. the workspace''s provider

create table if not exists public.sso_connections (
  id                        uuid primary key default gen_random_uuid(),
  customer_id               uuid not null unique references public.customers(id) on delete cascade,
  protocol                  text not null check (protocol in ('oidc', 'saml')),
  -- off: nothing changes. allowed: SSO beside passwords. required: passwords off for the workspace's own domains.
  mode                      text not null default 'off' check (mode in ('off', 'allowed', 'required')),
  -- OpenID Connect
  oidc_issuer               text check (oidc_issuer is null or (oidc_issuer ~ '^https://' and char_length(oidc_issuer) <= 500)),
  oidc_client_id            text check (oidc_client_id is null or char_length(oidc_client_id) <= 300),
  oidc_client_secret_sealed text,
  oidc_secret_set_at        timestamptz,
  -- SAML
  saml_metadata_url         text check (saml_metadata_url is null or (saml_metadata_url ~ '^https://' and char_length(saml_metadata_url) <= 1000)),
  saml_metadata_xml         text check (saml_metadata_xml is null or char_length(saml_metadata_xml) <= 200000),
  saml_idp_initiated        boolean not null default false,
  -- a first sign-in through SSO creates the account (Viewer, no project access); off = refused until invited
  create_accounts           boolean not null default true,
  -- under "required": may accounts outside the workspace's domains keep signing in with a password
  guests_may_use_password   boolean not null default true,
  -- the last successful test sign-in, and a hash of the settings it was run with: "required" needs a test that
  -- passed with the settings as they are now
  tested_at                 timestamptz,
  tested_settings_hash      text,
  created_by                uuid,
  updated_by                uuid,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  -- a connection that is switched on has what its protocol needs
  check (mode = 'off' or protocol <> 'oidc' or (oidc_issuer is not null and oidc_client_id is not null and oidc_client_secret_sealed is not null)),
  check (mode = 'off' or protocol <> 'saml' or (saml_metadata_url is not null or saml_metadata_xml is not null)),
  -- "required" only after a test passed
  check (mode <> 'required' or tested_at is not null)
);

comment on table public.sso_connections is
  'A workspace''s identity provider for single sign-on: one per workspace (0127). The client secret is stored sealed by the application. Service role only.';

-- ============================================================ 3. who is who at the provider

create table if not exists public.sso_identities (
  id             uuid primary key default gen_random_uuid(),
  connection_id  uuid not null references public.sso_connections(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  -- the provider's stable id for the person (OpenID Connect `sub`, SAML NameID): never the e-mail address
  subject        text not null check (char_length(subject) between 1 and 400),
  email          text,
  first_seen_at  timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  unique (connection_id, subject),
  unique (connection_id, user_id)
);

comment on table public.sso_identities is
  'Which provider user is which account, by the provider''s stable id (0127). Service role only.';

-- ============================================================ 4. nobody but the server

alter table public.sso_domains     enable row level security;
alter table public.sso_connections enable row level security;
alter table public.sso_identities  enable row level security;
revoke all on table public.sso_domains, public.sso_connections, public.sso_identities from public, anon, authenticated;
grant all on table public.sso_domains, public.sso_connections, public.sso_identities to service_role;

drop trigger if exists sso_domains_touch on public.sso_domains;
create trigger sso_domains_touch before update on public.sso_domains
  for each row execute function public.touch_updated_at();
drop trigger if exists sso_connections_touch on public.sso_connections;
create trigger sso_connections_touch before update on public.sso_connections
  for each row execute function public.touch_updated_at();

insert into public.schema_marks (migration, note)
values ('0127', 'single sign-on foundation: sso_domains, sso_connections, sso_identities')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;

-- Rollback:
--   drop table if exists public.sso_identities;
--   drop table if exists public.sso_connections;
--   drop table if exists public.sso_domains;
--   delete from public.schema_marks where migration = '0127';
