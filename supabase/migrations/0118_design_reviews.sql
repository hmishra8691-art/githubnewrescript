-- 0118 — SPECIALIST REVIEWS, KEPT (Level 5 roadmap A9, Phase 3, 2026-12-02).
--
--   design_reviews   one specialist review of a survey's questionnaire: four reviewers (methodologist, respondent
--                    advocate, programmer, analyst), each with a score from the rubric and the criteria behind it, and
--                    the disagreements between them. Written by /api/surveys/[id]/design-reviews after the engine ran
--                    the review on the definition sent; read there to show how the scores moved.
--
--     overall        the mean of the four scores, 0 to 100
--     scores         { methodologist, respondent, programmer, analyst } → 0 to 100
--     review         the whole review as returned (criteria, findings, disagreements, agreed cuts), at most 400 kB
--     definition_hash the definition it was run on, so two runs on the same survey can be told apart from a change
--
-- Additive. Row-level security on, no policy (service role only, after the route's own project check).
--
-- Rollback:
--   drop table if exists public.design_reviews;

create table if not exists public.design_reviews (
  id               uuid primary key default gen_random_uuid(),
  survey_id        uuid not null references public.surveys(id) on delete cascade,
  overall          integer not null check (overall between 0 and 100),
  scores           jsonb not null check (jsonb_typeof(scores) = 'object'),
  review           jsonb not null check (jsonb_typeof(review) = 'object' and pg_column_size(review) <= 400000),
  definition_hash  text not null check (char_length(definition_hash) between 8 and 128),
  version_label    text check (version_label is null or char_length(version_label) <= 100),
  created_by       uuid,
  created_at       timestamptz not null default now()
);
create index if not exists design_reviews_survey_idx on public.design_reviews (survey_id, created_at desc);
alter table public.design_reviews enable row level security;

insert into public.schema_marks (migration, note) values ('0118', 'design_reviews: specialist reviews of a questionnaire (A9)')
on conflict (migration) do update set applied_at = now(), note = excluded.note;
