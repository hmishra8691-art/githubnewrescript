-- 0121 — A REPORT'S SAVE HISTORY (Level 5 roadmap R11, Phase 3, 2026-12-02).
--
--   analytics_report_revisions   one row per save of a report or dashboard DRAFT (analytics_report_versions holds
--                                the PUBLISHED versions; this is the editing history between them). Written by the
--                                analytics route when a report is saved, read by /api/surveys/[id]/report-history.
--
--     revision         1, 2, 3 … per report
--     definition       the whole definition as saved, at most 2 MB
--     summary          what changed from the save before, in words (from diffReport)
--     kind             baseline (the state found when history began) | save | merge (two people's edits merged) |
--                      restore (an earlier revision brought back)
--     row_updated_at   the report row's updated_at after this save. A later save made on an older copy names that
--                      stamp, and this is how the copy both people started from is found, to merge instead of refuse
--
-- Additive. Row-level security on, no policy (service role only, after the route's own project check).
-- The route keeps the newest 200 revisions of a report.
--
-- Rollback:
--   drop table if exists public.analytics_report_revisions;

create table if not exists public.analytics_report_revisions (
  id              bigint generated always as identity primary key,
  survey_id       uuid not null references public.surveys(id) on delete cascade,
  report_id       uuid not null references public.analytics_reports(id) on delete cascade,
  revision        integer not null check (revision >= 1),
  name            text check (name is null or char_length(name) <= 300),
  definition      jsonb not null check (jsonb_typeof(definition) = 'object' and pg_column_size(definition) <= 2000000),
  summary         text not null default '' check (char_length(summary) <= 1000),
  kind            text not null default 'save' check (kind in ('baseline', 'save', 'merge', 'restore')),
  restored_from   integer check (restored_from is null or restored_from >= 1),
  row_updated_at  timestamptz not null,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  unique (report_id, revision)
);
create index if not exists analytics_report_revisions_stamp_idx on public.analytics_report_revisions (report_id, row_updated_at);
create index if not exists analytics_report_revisions_survey_idx on public.analytics_report_revisions (survey_id);
alter table public.analytics_report_revisions enable row level security;

insert into public.schema_marks (migration, note) values ('0121', 'analytics_report_revisions: the save history of a report draft, and the base for merging two edits (R11)')
on conflict (migration) do update set applied_at = now(), note = excluded.note;
