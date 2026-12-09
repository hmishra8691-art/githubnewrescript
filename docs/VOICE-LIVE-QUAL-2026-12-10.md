# Voice input, live sessions and the transcript — audit and first pass (10 December 2026)

Scope: the brief "Voice Input, Live Qualitative Sessions, Transcription & AI Analysis Enhancements". This pass covers
voice input on every text field, the live session's video stage, the transcript while a session runs, and the audit
of how transcripts are stored, and (second pass) the analysis written after a session.

## 1. What was there before

### Voice input

Three separate microphones, each on the screens someone had remembered:

| Where | How it heard | File |
|---|---|---|
| Intelligent mode, theme assistant, study design, qualitative plan | records, then the Studio's speech-to-text (metered) | `apps/studio/lib/useVoiceInput.ts` |
| Analytics "Ask", Help assistant | the browser's recogniser | `apps/studio/components/analytics/DictateButton.tsx` |
| A survey's open-text question | the browser's recogniser, or the runtime's speech-to-text with the respondent's consent | `packages/renderer/src/SpeechInput.tsx` |

Every other text field had none. The participant's page of a text group session (`/g/<code>`) had none; neither
did the booking form, the portal, the observer's chat in a live session, or most Studio forms.

### Live sessions

The room, signalling, consent, recording and the merge of per-speaker transcripts were all in place
(`packages/analytics/src/live`, migration 0071). The page had Mute and Camera buttons as plain text buttons; tiles
were a fixed grid of small tiles (220 px minimum), the same for everyone; the only way a tile grew was the
moderator's spotlight; nobody could see who else was muted.

### The transcript

- Each person's own browser records their own microphone in 30-second chunks and uploads each chunk.
- A chunk is transcribed by the Studio's speech-to-text **only when the moderator's console asks** (every 8 seconds
  while that console is open) or at Finalize.
- The moderator's console showed the last twelve turns. Observers saw the same. **Participants saw no transcript.**
- So the transcript on screen was 30 to 60 seconds behind, and stopped if the moderator's console was closed.

## 2. Where transcripts are stored (the audit the brief asked for)

Read from the code and the migrations; no row of production data was read.

| Stage | Table (migration) | What a row is | Linked by |
|---|---|---|---|
| Audio while live | `media_objects`, private bucket, kind `qual_recording` (media pipeline) | one chunk of one person's audio (and video, if recorded) | `live_room_tracks.media_id` |
| Per-chunk transcript | `live_room_tracks.transcript` (0071) | `{text, segments: [{start, end, text}], model, language}` for one chunk | `room_id`, `member_id`, `seq`, `start_ms` |
| Live captions (new) | `live_room_captions` (0124) | one phrase a person's browser heard, with start and end | `room_id`, `member_id`, `seq` |
| Who is who | `live_room_members` (0071) | role, handle (Moderator, P1, P2 …), consent, state | `room_id` |
| The session | `live_rooms` (0071) | status, settings, start and end, and the ids of the qualitative session and transcript it became | `qual_session_id`, `transcript_id` |
| The finished transcript | `qual_transcripts` (0065) | `segments` (id, speaker, start, end, text), `speakers`, `meta` | `session_id` → `qual_sessions` |
| Coding, synthesis | `qual_codings`, synthesis tables (0065, 0070) | excerpts and themes over transcript segments | `transcript_id` |

Answers to the brief's questions:

- **Speaker identity** is not guessed. Each chunk and each caption comes from one member's own microphone, so the
  speaker is the member id on the row; the handle is looked up from `live_room_members`.
- **Timestamps**: `start_ms` on the server's clock for every chunk and caption; segments inside a chunk are offsets
  from its start; the finished transcript has seconds from the session's start.
- **Incremental or at the end?** Chunks are stored as they finish (every 30 seconds). Captions are stored as each
  phrase ends. The finished `qual_transcripts` row is written once, at Finalize.
- **A participant disconnects**: chunks not yet uploaded are kept in that browser's IndexedDB and uploaded when the
  tab comes back. A tab closed for good loses at most its last, unfinished chunk — and, now, its captions for that
  stretch are already stored.
- **The session ends unexpectedly**: the room stays `live` until someone ends it; chunks already uploaded are safe.
- **Duplication**: a chunk is keyed `(room, member, kind, seq)` and a caption `(room, member, seq)`; a retried
  upload or send is the same row. Chunk transcription takes a lease, so two transcribers never do one chunk twice.
- **How AI analysis reads it**: from `qual_transcripts.segments` through the qualitative workspace
  (`apps/studio/lib/qual/qualWorkspace.ts`), after auto-coding is queued at Finalize.

### Faults found

1. **Participants never saw the transcript, and nobody saw it in real time.** Fixed in this pass (section 4).
2. **No transcript at all without speech-to-text.** With no provider configured, or a wallet refusal, Finalize
   refused and the session had no transcript. Fixed: the live captions become the transcript, marked as such.
3. **A failed or missing chunk left a hole** in the finished transcript, with a warning and no words. Fixed: the
   caption heard at the time fills it, listed in `meta.captions.segments`.
4. **Two Finalize requests at once could write two transcripts** of one session (the check was before a long
   transcription step). Fixed: the room is re-read just before the insert.
5. **Transcription while live depends on the moderator's console being open.** Not changed. The captions do not
   depend on it; the recording's transcription still does until Finalize.
6. **Finalize is manual.** A session that is ended and never finalized has its chunks and captions but no row in
   `qual_transcripts`, so it does not appear in coding or synthesis. Not changed in this pass.

## 3. Voice input on every text field

One component, `VoiceDock` (`packages/renderer/src/VoiceDock.tsx`), mounted once in each app's root layout. When a
text field has the focus a small microphone button sits in its lower right corner. Press it and speak; the words go
in at the caret and can be edited like typed text. The field's own change handler receives them, so limits,
validation and saving behave as for typing. Typing is unchanged.

- Offered on a textarea and on text and search inputs. Not on e-mail, password, number, date, one-time-code or
  card fields (`voiceDockCore.ts`).
- A screen that already has its own microphone beside a field keeps it; the dock does not add a second.
- A survey question keeps its own dictation, which follows the survey's setting and asks the respondent's consent.
- It uses the browser's speech recogniser (Chrome, Edge, Safari). In the Studio, on a project page, a browser
  without one records a short clip and uses the Studio's speech-to-text, metered to that project.
- A blocked microphone, no microphone, nothing heard, and an unsupported browser are each said in words.
- `data-no-voice` on a field or a container opts it out.

This covers the group session's answer box, the booking and registration forms, the observer's chat and notes, the
AI design generators and every "describe" box, without each needing its own code.

## 4. The live session

### Video stage (`packages/renderer/src/LiveStage.tsx`, used by participants, observers and the moderator)

- Tiles fill the width: a gallery sized by how many people there are, or a speaker view with one large tile and
  the rest in a strip.
- Each viewer arranges their own: Gallery or Speaker, pin a person to the centre, minimise a tile to its name, hide
  their own picture, follow whoever is speaking, full screen. Kept for the tab; sent to nobody.
- The large tile is the viewer's pin, else a shared screen, else the moderator's spotlight, else the person
  speaking. The page says which.
- On every tile: a muted-microphone mark, a "camera off" card instead of a black frame, a green ring while that
  person speaks.
- The participant's own controls are large buttons with an icon and a word, red when the microphone or camera is
  off, fixed to the bottom of the room.
- A change of layout does not restart anyone's sound or picture; a minimised tile still plays its sound.

### Transcript while the session runs

- Each person's browser runs its speech recogniser on their own speech while they may be recorded (the session is
  live and recorded, they agreed to the recording, their microphone is on) and sends each finished phrase to the
  room. It is stored at once (`live_room_captions`).
- Everyone in the room — participants, observers, the moderator — sees one transcript panel: speaker, minute and
  second, text, newest at the bottom. Their own words appear as they speak.
- When a person's 30-second chunk has been transcribed from the recording, that text replaces their live captions
  for those 30 seconds. Each line says which source it is.
- An observer is never captioned. A participant who did not agree to the recording is never captioned.

## 5. The analysis of a session (second pass, patch 0364)

When a live session is finalized, the Qualitative panel opens **Session analysis** and the analysis of that
session is written without being asked for. For any other transcript (an imported one, a transcribed recording, an
AI interview, a text group) it is written on request from the same tab.

### What is written

| Part of the brief | On the page |
|---|---|
| Participant-wise analysis | each participant: opinions and perceptions, experiences, concerns, their own words quoted, how many turns and what share of the talk was theirs |
| Theme identification | themes with their kind (shared view, difference, pain point, unmet need, behaviour …), whether people agreed, who is in the theme, the points and quotes |
| Discussion summary | main points, where people differed, what was unexpected |
| Research insights | key findings, conclusions, recommendations (each naming the findings it rests on), verbatim quotes with speaker and time |
| Original beside interpretation | every statement has chips "speaker · time"; pressing one shows that turn's own words |

A download gives the whole analysis as a document, each statement with who said it and when.

### Nothing is kept unless the transcript carries it

The model is given the transcript as numbered turns and must cite turns for every statement. What comes back is
checked in code (`packages/analytics/src/qual/sessionAnalysis.ts`), and a statement is **held back** when:

- it cites no turn, or a turn that does not exist;
- it rests only on the moderator's words;
- it is about one participant but cites someone else's turns;
- a quote's words are not in the turn it names (compared letter by letter; never repaired);
- a quote is given as one person's and the turn is another's, or it quotes the moderator;
- it states a number of people that its own evidence does not bear out;
- a theme has no point left, or a recommendation rests on no finding that was kept.

What is held back is listed at the end of the page with the reason, and is in neither the analysis nor the
download. Who is in a theme, how many people a finding rests on, and how much each person spoke are counted from
the transcript, never taken from the model. "Sentiment" and the kind of a theme are the model's reading, and the
page says so.

### Privacy, cost, storage

- The transcript is redacted before it is sent (the study's names list, e-mail addresses, phone numbers) and fenced
  as data. A quote is stored as a position in the original turn, so someone without the right to contact details
  sees it redacted.
- One metered call for a session of up to about an hour of talk; a longer one is read in parts with one more call
  to combine them. The final result is checked against the whole transcript. An estimate is available without
  calling the model.
- Kept with the transcript itself (`qual_transcripts.meta.sessionAnalysis`), so there is **no migration**, and an
  analysis cannot be separated from the transcript it was written from. A current analysis is returned as it is;
  asking again does not pay again unless "Write again" is pressed. When the transcript is corrected the page says
  the analysis is out of date.
- Needs Data view to read and Analytics edit to write, like the Synthesis tab.

### Found on the way

Phone numbers written as five digits and six ("07700 900123", "+44 7700 900123") were not being redacted anywhere
— not here, not in synthesis, not in AI interviews. Fixed in both places the rule lives
(`analytics/qual/redact.ts`, `engine/aiInterviewSafety.ts`).

Migration 0124 as first delivered did not record itself in `schema_marks` and its table was not classified for
tenancy; the tenancy audit caught both. Corrected in this patch — use the 0124 file from this patch.

## 6. Automatic for every transcript, editable, and in reports (third pass, patch 0365)

### Written for every new transcript, also when nobody is there

- Every path that makes a transcript marks it as wanting an analysis (`meta.sessionAnalysisWanted`): a finalized
  live session, a closed text group, a transcribed recording, a long recording, an import.
- The qualitative scheduler (`/api/cron/qual-jobs`) does two more things each run. It marks transcripts made in
  the last two days that have neither an analysis nor the mark — this is what catches a transcript made by a
  path with nobody there. Then it writes up to three marked analyses, under the same standing check a
  background coding job has (an active author with rights on an unlocked project, the platform's AI key, room in
  the wallet).
- The page does the same when someone opens Session analysis on a marked transcript before the scheduler reached
  it. A lease on the mark stops the page and the scheduler writing the same one.
- The mark's attempt count is raised before the model is called. An attempt that is cut off still counts, so three
  attempts is the most that is ever paid for; after that the tab says why and offers the button.
- A setting on the tab, on by default: "Write the analysis of every new transcript automatically". Off, nothing is
  marked.
- Two days is deliberate: switching this on does not reach back through a project's old transcripts and bill for
  them. Older transcripts are analysed on request.

### Editable on the page

"Edit" on the tab. Each change is saved at once, with the version it was made on (a change on an older version is
refused and the page reloads, so two people cannot overwrite each other).

- **Reword** a statement: the evidence stays as it was and the statement is marked "Reworded".
- **Remove** a statement, a theme or a quote. Removing a finding renumbers the rest; a recommendation that rested
  only on it goes too, and the page says so.
- **Add your own** statement, finding, conclusion or recommendation: marked "Researcher's note". It is the
  researcher's, so it needs no turn behind it; turns it does cite must be participants' turns of that transcript.
- A quote is the participant's own words: it can be removed, never changed. A theme can be renamed.
- "Write again" on an edited analysis asks first, because it replaces the edits.
- The download, the Word report and report blocks all print the marks.

### In reports

- **The report builder** (Analytics → Reports → Build): the review step lists the project's analysed sessions,
  ticked. Each is added after the survey's findings as its own section — an opening paragraph saying it is one
  session's discussion and not a measurement of a population, then summary, key findings, themes, participant by
  participant, conclusions, recommendations. A report can be built from sessions alone.
- **An existing report**: "Add a qualitative session" in the report editor's side panel adds the same blocks. They
  are ordinary text blocks: editable, movable, removable.
- **The qualitative Word report**: a "Session analyses" section, one sub-section per analysed session.
- One function writes the sections for all three and for the download, so they cannot say different things.
  Quotes are redacted for a reader without the right to contact details.

## 7. Not done

- **The session analysis has not been run with a real AI model.** No provider is configured in this environment.
  Every check on the model's output is tested with written replies, including wrong ones, and the page was tested
  in a browser with such a reply; how good a real model's analysis is has not been seen.
- **AI-moderated interviews are not analysed automatically.** A study can have hundreds, each its own transcript,
  and each analysis is a metered call. Any of them can be analysed from the tab. Say if you want them included.
- **The scheduler's part was not run**: marking and writing from `/api/cron/qual-jobs` needs a database and the
  platform's AI key. The rules of the mark (once, a lease, three attempts) are unit-tested; the route was
  type-checked and passes the auth audit, nothing more.
- **The report builder's list of sessions and "Add a qualitative session" were not opened in a browser** (they
  need a saved project; the sandbox has none). The blocks they insert are unit-tested.
- A session's blocks in a report are a copy made when they are added: editing the analysis afterwards does not
  change a report that already has them.
- A long session's automatic analysis takes several model calls and may not finish inside one scheduler run; it
  is then retried, up to three times, and after that is written from the page.
- The analysis is not in the qualitative PowerPoint deck or the highlight reel.
- An added statement's evidence cannot be picked on the page yet (the function accepts turn ids; the page adds
  the statement without any).
- **The saved-project path of the analysis was not run against a database** (reading and writing
  `qual_transcripts.meta`); it was run in the Studio's sandbox, which keeps it in the page.
- **Migration 0124 is not applied anywhere.** Applying it to staging needed an approval that was not given in
  time. Without it nothing breaks: no captions are kept, and the transcript comes from the recordings as before.
- **The full live-session browser test was not completed in this environment**; see the test section of the
  progress note for what ran.
- Live captions need Chrome, Edge or Safari. A person on Firefox is transcribed from their recording, 30 to 60
  seconds later.
- The browser's recogniser is a service of the browser's maker: while it is on, that person's audio goes there.
  The consent text of a session does not yet say so; it should before this is used with participants.
- The caption language is the browser's, or the moderator's "spoken language" choice for the moderator. There is
  no per-session language setting for participants.
- The moderator cannot hide the transcript from participants.
- Participant pages have no server speech-to-text fallback for the microphone button (the Studio has).
- Sessions are still finalized by hand; transcription of recordings while live still needs the moderator's console.
- Rich-text editors (contenteditable) do not get the microphone.
