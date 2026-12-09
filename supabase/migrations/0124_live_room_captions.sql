-- 0124 — live captions of a live session (2026-12-10).
--
-- A live session's transcript was made only from each person's recorded audio, in 30-second chunks, and only while
-- the moderator's console was open: the room saw it half a minute to a minute late, participants never saw it, and
-- a chunk that failed to upload or to transcribe left a hole. Each person's own browser now also sends the phrases
-- it hears them say (the browser's speech recogniser), as they become final:
--
--   live_room_captions   one phrase: the room, the member who said it (their own microphone, so the speaker is
--                        known, not guessed), that member's caption number (`seq` — a retried send is the same row),
--                        when it started and ended on the server's clock (epoch ms), the words
--
-- A caption is the transcript's first draft. The recording's transcription replaces it, for display and in the
-- finalized transcript, for the stretch of time its chunk covers; where no chunk is transcribed the caption stands
-- (packages/analytics/src/live/merge.ts). Captions are kept under the rule recordings are: the session is live and
-- recorded, and a participant agreed to the recording.
--
-- Access is the same as live_room_notes / live_room_tracks (0071): the Studio's and the respondent app's routes
-- write with the service role; roles that may read responses may SELECT; nobody else can do anything.
--
-- Re-runnable. Touches no existing table. Without it, live sessions work exactly as before (no captions are kept;
-- the transcript comes from the recordings alone).
-- Undo (destroys this data):  drop table if exists public.live_room_captions;

create table if not exists public.live_room_captions (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.live_rooms(id) on delete cascade,
  survey_id   uuid not null references public.surveys(id) on delete cascade,
  member_id   uuid not null references public.live_room_members(id) on delete cascade,
  seq         integer not null check (seq >= 0),
  start_ms    bigint not null check (start_ms > 0),
  end_ms      bigint not null check (end_ms >= start_ms),
  text        text not null check (length(text) between 1 and 2000),
  created_at  timestamptz not null default now(),
  unique (room_id, member_id, seq)
);
create index if not exists live_room_captions_room_idx on public.live_room_captions (room_id, start_ms);

alter table public.live_room_captions enable row level security;
drop policy if exists live_room_captions_data_read on public.live_room_captions;
create policy live_room_captions_data_read on public.live_room_captions for select to authenticated using (
  public.rescript_project_role(auth.uid(), survey_id) in ('owner', 'project_admin', 'editor', 'programmer', 'reviewer', 'viewer', 'viewer_data', 'deployment_manager')
  or public.rescript_is_platform_admin(auth.uid()));
revoke all on public.live_room_captions from anon;
revoke insert, update, delete, truncate on public.live_room_captions from authenticated;

comment on table public.live_room_captions is 'Live captions of a live session (0124): phrases each person''s own browser heard them say. The first draft of the transcript; the recording''s transcription replaces it.';

insert into public.schema_marks (migration, note) values ('0124', 'live_room_captions: live captions of a live session, the first draft of its transcript')
on conflict (migration) do update set applied_at = now(), note = excluded.note;
