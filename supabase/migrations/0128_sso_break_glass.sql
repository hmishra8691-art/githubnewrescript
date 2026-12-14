-- 0128 — single sign-on: break-glass accounts (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 3 of 6).
--
-- When a workspace makes single sign-on the only way in, a broken or misconfigured identity provider would lock the
-- whole workspace out. A break-glass account is a workspace administrator who keeps a password and ResLens's own
-- two-step sign-in, can sign in when the provider cannot, and can switch single sign-on back to "allowed".
--
-- One column. The rule that "required" needs at least one such account, active, a workspace administrator and with
-- two-step sign-in set up, is checked by the application when the switch is made (it spans three tables). A
-- signed-in database role cannot write the column: 0055 limits `authenticated` to four named columns of `profiles`.
--
-- Re-runnable. Rollback:  alter table public.profiles drop column if exists sso_break_glass;

alter table public.profiles add column if not exists sso_break_glass boolean not null default false;
comment on column public.profiles.sso_break_glass is
  'Keeps password sign-in (with two-step) when the workspace requires single sign-on (0128). Set by a workspace or platform administrator.';

insert into public.schema_marks (migration, note)
values ('0128', 'profiles.sso_break_glass: accounts that keep a password when the workspace requires single sign-on')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
