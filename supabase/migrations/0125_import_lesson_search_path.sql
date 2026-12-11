-- 0125 — a fixed search path for rescript_import_lesson_add (2026-12-11; platform audit SEC-6).
--
-- WHAT WAS WRONG. The function was created in 0122 without `set search_path`, so the names inside it are looked up
-- along the caller's search path. It is the one function of this schema the database linter reports for that
-- ("function_search_path_mutable"). It is not security definer and only the service role may call it, so nothing
-- could be reached through it today; the fixed path removes the question.
--
-- THE FIX. The function's search path is `public`. Nothing else about it changes. Re-runnable.
--
-- WHAT THIS DOES NOT CHANGE, AND WHY. The linter also lists six security-definer functions that a signed-in
-- database role may execute: current_customer_id(), "current_role"(), rescript_is_platform_admin(uuid),
-- rescript_project_role(uuid, uuid), rescript_recruitment_project_customer(uuid) and
-- rescript_vendor_integration_customer(uuid). They are called by the row-level-security policies of the
-- `authenticated` role (about 250 policies on production), and a policy runs as the role that queries, so that role
-- must be able to execute them: revoking EXECUTE would make every one of those policies fail with "permission
-- denied for function". They stay as they are. The first two take no argument and answer only about the caller.
-- The other four take an id, so a signed-in database role can ask them about an id that is not its own (is this
-- user a platform administrator, what is this user's role on this survey, which customer owns this project). That
-- is a small disclosure of ids and roles, not of data, and it is open: closing it means either checking the
-- argument against auth.uid() inside each function or moving them out of the API schema, and either needs every
-- policy tested on staging first.
--
-- Rollback:
--   alter function public.rescript_import_lesson_add(uuid, text, text, jsonb, uuid) reset search_path;
alter function public.rescript_import_lesson_add(uuid, text, text, jsonb, uuid) set search_path = public;

insert into public.schema_marks (migration, note) values ('0125', 'rescript_import_lesson_add has a fixed search path')
  on conflict (migration) do update set applied_at = now(), note = excluded.note;
