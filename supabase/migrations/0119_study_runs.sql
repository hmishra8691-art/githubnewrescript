-- 0119 — THE STUDY RUN (Level 5 roadmap A11, Phase 3, 2026-12-02).
--
--   study_runs   one study's run through its lifecycle (design, programming, testing, soft launch, fieldwork,
--                cleaning, analysis, reporting): the autonomy level, the current stage, every checkpoint with its
--                exit test and decision, what waits for a person, and the log. The engine's StudyRun (studyRun.ts) is
--                stored whole in `run`; autonomy and stage are copied out for listing. Written by
--                /api/surveys/[id]/study-run.
--
--     status       active (at most one per survey) | closed
--
-- Additive. Row-level security on, no policy (service role only, after the route's own project check).
--
-- Rollback:
--   drop table if exists public.study_runs;

create table if not exists public.study_runs (
  id          uuid primary key default gen_random_uuid(),
  survey_id   uuid not null references public.surveys(id) on delete cascade,
  status      text not null default 'active' check (status in ('active', 'closed')),
  autonomy    text not null check (autonomy in ('ask_everything', 'checkpoints', 'run_to_fieldwork', 'run_until_spend_or_publish')),
  stage       text not null check (stage in ('design', 'programming', 'testing', 'soft_launch', 'fieldwork', 'cleaning', 'analysis', 'reporting')),
  run         jsonb not null check (jsonb_typeof(run) = 'object' and pg_column_size(run) <= 1000000),
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists study_runs_one_active on public.study_runs (survey_id) where status = 'active';
create index if not exists study_runs_survey_idx on public.study_runs (survey_id, created_at desc);
alter table public.study_runs enable row level security;

insert into public.schema_marks (migration, note) values ('0119', 'study_runs: a study''s run through its lifecycle with autonomy levels (A11)')
on conflict (migration) do update set applied_at = now(), note = excluded.note;
