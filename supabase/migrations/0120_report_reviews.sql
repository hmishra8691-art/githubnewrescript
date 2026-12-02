-- 0120 — CLIENT REVIEWS OF A PUBLISHED REPORT (Level 5 roadmap R7, Phase 3, 2026-12-02).
--
--   analytics_report_reviews   a client's comment, approval or request for changes on ONE PUBLISHED VERSION of a
--                              report, and the research team's replies. Written through the share link's gate
--                              (/api/share/<token>/reviews) by a signed-in viewer, and by the team through
--                              /api/surveys/[id]/report-reviews.
--
--     report_version   the version reviewed. An approval is of what that version froze, never of the report at large
--     kind             comment | approve | request_changes
--     from_team        a reply by the research team; the team can comment, never approve (checked below)
--     share_id         the link it was written through; kept null if that link is later deleted
--     block_id         the block of the report a comment is about, when it is about one
--     parent_id        the comment a reply answers
--
-- Additive. Row-level security on, no policy (service role only, after the route's own gate).
--
-- Rollback:
--   drop table if exists public.analytics_report_reviews;

create table if not exists public.analytics_report_reviews (
  id              uuid primary key default gen_random_uuid(),
  survey_id       uuid not null references public.surveys(id) on delete cascade,
  report_id       uuid not null references public.analytics_reports(id) on delete cascade,
  share_id        uuid references public.analytics_shares(id) on delete set null,
  report_version  integer not null check (report_version >= 1),
  kind            text not null check (kind in ('comment', 'approve', 'request_changes')),
  body            text not null default '' check (char_length(body) <= 4000),
  block_id        text check (block_id is null or char_length(block_id) <= 80),
  parent_id       uuid references public.analytics_report_reviews(id) on delete cascade,
  author_user_id  uuid,
  author_email    text check (author_email is null or char_length(author_email) <= 320),
  author_name     text check (author_name is null or char_length(author_name) <= 200),
  from_team       boolean not null default false,
  resolved_at     timestamptz,
  resolved_by     uuid,
  created_at      timestamptz not null default now(),
  constraint analytics_report_reviews_team_comments_only check (not (from_team and kind <> 'comment')),
  constraint analytics_report_reviews_body_needed check (kind = 'approve' or char_length(btrim(body)) > 0)
);
create index if not exists analytics_report_reviews_report_idx on public.analytics_report_reviews (report_id, report_version, created_at);
create index if not exists analytics_report_reviews_survey_idx on public.analytics_report_reviews (survey_id, created_at desc);
alter table public.analytics_report_reviews enable row level security;

insert into public.schema_marks (migration, note) values ('0120', 'analytics_report_reviews: client comments and approvals on a published report version (R7)')
on conflict (migration) do update set applied_at = now(), note = excluded.note;
