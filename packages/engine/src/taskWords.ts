/**
 * THE RESPONDENT-FACING WORDS OF THE TASK QUESTION TYPES (December 2026) — the tree test, the journey map, the
 * prototype test, the website task and the recorded answer (camera or screen).
 *
 * These were English in the renderer: a survey fielded in Hindi showed "I'd find it here" and "I'm done". They are
 * interface strings like "This question is required." — listed for translation (`ui:<id>`) when, and only when, the
 * survey has a question of the type (`for`), so a survey without a tree test is not asked to translate its buttons.
 *
 * A leaf module on purpose: `localization.ts` puts these in `UI_STRINGS`, and the modules that word a validation
 * message (journeyMap.ts, prototypeTest.ts) read them through `taskText` without importing localization.
 *
 * NOT here: the researcher's own wording (question text, stages, touchpoints, menu items, the give-up choice, the
 * consent text) — those are the survey's content and are translated as content.
 */
export type TaskWordsFor = "tree" | "journey" | "proto" | "site" | "rec";
export interface TaskWord { id: string; en: string; hint: string; for: TaskWordsFor }

const W = (f: TaskWordsFor, what: string, rows: [id: string, en: string, hint: string][]): TaskWord[] => rows.map(([id, en, hint]) => ({ id, en, hint: `${what} — ${hint}`, for: f }));

export const TASK_UI_STRINGS: TaskWord[] = [
  ...W("tree", "tree test", [
    ["tree_here", "I’d find it here", "the button that gives the open item as the answer"],
    ["tree_chosen", "✓ Your answer", "beside the item chosen"],
    ["tree_status_answer", "Your answer: {place}. Open another item to change it.", "status line once answered"],
    ["tree_status_gave_up", "You said you can't find it. Open an item to keep looking.", "status line after giving up"],
    ["tree_status_open", "Open: {place}", "status line naming the open item"],
    ["tree_status_start", "Open an item to look inside it.", "status line before anything is opened"],
    ["tree_empty", "There is no menu to look through.", "shown when the question has no tree"],
    ["tree_required", "Please choose where you would look.", "validation"],
    ["tree_required_or", "Please choose where you would look, or “{giveUp}”.", "validation, when giving up is offered"],
  ]),
  ...W("journey", "journey map", [
    ["journey_empty", "There are no stages to go through.", "shown when the question has no stages"],
    ["journey_how", "How did “{stage}” feel?", "name of a stage's scale, read by screen readers"],
    ["journey_used", "What you used at “{stage}”", "name of a stage's touchpoints, read by screen readers"],
    ["journey_note_low", "What went wrong here?", "label of the comment box at a stage scored negative"],
    ["journey_note_required", "What happened here?", "label of a required comment box"],
    ["journey_note_optional", "What happened here? (optional)", "label of an optional comment box"],
    ["journey_skip", "I didn’t go through this stage", "the tick box that skips a stage"],
    ["journey_status_start", "Score each stage from negative to positive.", "status line before any score"],
    ["journey_status_n", "{n} of {total} stages scored.", "status line"],
    ["journey_neutral", "Neutral", "the middle of the scale (0)"],
    ["journey_5_neg2", "Very negative", "5-point scale, −2"], ["journey_5_neg1", "Somewhat negative", "5-point scale, −1"],
    ["journey_5_pos1", "Somewhat positive", "5-point scale, +1"], ["journey_5_pos2", "Very positive", "5-point scale, +2"],
    ["journey_7_neg3", "Extremely negative", "7-point scale, −3"], ["journey_7_neg2", "Quite negative", "7-point scale, −2"], ["journey_7_neg1", "Slightly negative", "7-point scale, −1"],
    ["journey_7_pos1", "Slightly positive", "7-point scale, +1"], ["journey_7_pos2", "Quite positive", "7-point scale, +2"], ["journey_7_pos3", "Extremely positive", "7-point scale, +3"],
    ["journey_required_all", "Please say how each stage felt.", "validation"],
    ["journey_required_one", "Please say how “{stage}” felt.", "validation, one stage left"],
    ["journey_required_some", "Please say how these stages felt: {stages}.", "validation, several stages left"],
    ["journey_or_skip", "If you did not go through one, tick “{skip}”.", "added to the validation message when a stage may be skipped"],
    ["journey_one_scored", "Please score at least one stage you went through.", "validation, every stage skipped"],
    ["journey_note_missing_low", "Please say what went wrong at {stages}.", "validation, comment missing at a negative stage"],
    ["journey_note_missing", "Please add a few words about {stages}.", "validation, comment missing"],
  ]),
  ...W("proto", "prototype test", [
    ["proto_empty", "There is no design to try.", "shown when the question has no screens"],
    ["proto_link", "Link {n} of {total} on this screen", "name of a link area, read by screen readers"],
    ["proto_status_start", "Click in the design as you would on the real thing.", "status line at the start"],
    ["proto_status_miss", "Nothing happens there. Try somewhere else on the screen.", "status line after a click that hit no link"],
    ["proto_status_done", "Thank you — this task is finished.", "status line once finished"],
    ["proto_status_gave_up", "You stopped this task.", "status line after giving up"],
    ["proto_done", "I’m done", "the button that ends the task where the respondent is"],
    ["proto_required", "Please try the task in the design.", "validation"],
    ["proto_required_or", "Please try the task in the design — or choose “{giveUp}”.", "validation, when giving up is offered"],
  ]),
  ...W("site", "website task", [
    ["site_empty", "There is no website to open.", "shown when the question has no address"],
    ["site_open", "Open the website", "the button that opens the site"],
    ["site_open_again", "Open the website again", "the same button after the first opening"],
    ["site_new_tab", "It opens in a new tab ({host}). Do the task there, then come back to this tab.", "note under the button"],
    ["site_how", "How did it go?", "name of the two outcome buttons, read by screen readers"],
    ["site_done", "I finished the task", "outcome button"],
    ["site_open_first", "Open the website first — “{done}” becomes available after that.", "note while the outcome button is unavailable"],
    ["site_paste", "Paste the address of the page you ended on", "label of the address box"],
    ["site_required", "Please try the task, then say whether you finished it.", "validation"],
    ["site_required_or", "Please try the task, then say whether you finished it — or choose “{giveUp}”.", "validation, when giving up is offered"],
    ["site_open_before_done", "Please open the website and try the task before saying you finished it.", "validation"],
    ["site_paste_required", "Please paste the address of the page you ended on.", "validation"],
  ]),
  ...W("rec", "video or screen recording", [
    ["rec_camera_on", "Turn on the camera", "button, camera recording"],
    ["rec_choose_share", "Choose what to share", "button, screen recording"],
    ["rec_start", "Start recording", "button"],
    ["rec_stop", "Stop", "button; the time follows it"],
    ["rec_redo", "Re-record", "button"],
    ["rec_saving", "Saving…", "button while the recording is being saved"],
    ["rec_or", "or", "between the record button and the upload button"],
    ["rec_upload_video", "Upload a video file", "button, camera recording"],
    ["rec_upload_screen", "Upload a screen recording", "button, screen recording"],
    ["rec_consent_camera", "Tick the consent box above to turn on the camera.", "note while consent is not given"],
    ["rec_consent_screen", "Tick the consent box above to start sharing your screen.", "note while consent is not given"],
    ["rec_transcribing", "transcribing…", "beside a saved recording"],
    ["rec_playback", "Your recorded answer", "name of the playback, read by screen readers"],
    ["rec_camera_preview", "Camera preview", "name of the live picture, read by screen readers"],
    ["rec_sharing", "What you are sharing", "name of the live picture of a shared screen, read by screen readers"],
    ["rec_live_recording", "Recording", "announced by screen readers"],
    ["rec_live_saving", "Saving your video", "announced by screen readers"],
    ["rec_live_saved", "Video saved", "announced by screen readers"],
    ["rec_rec", "REC", "the red recording mark beside the time"],
    ["rec_unsupported", "Video recording is not supported by this browser — please upload a video file instead.", "message"],
    ["rec_no_camera", "No camera available (or permission was refused) — please upload a video file instead.", "message"],
    ["rec_no_screen", "This browser cannot record the screen (phones and tablets cannot share theirs) — please upload a screen recording instead, or use a computer.", "message"],
    ["rec_nothing_shared", "Nothing was shared, so nothing is being recorded. Press the button again and choose a tab, a window or your screen.", "message"],
    ["rec_no_mic", "Your microphone is off, so this recording will have no sound. You can still record your screen.", "message"],
    ["rec_nothing_recorded", "Nothing was recorded — please try again.", "message"],
    ["rec_save_failed", "Could not save the video.", "message"],
  ]),
];

const EN = new Map(TASK_UI_STRINGS.map((w) => [w.id, w.en]));

/** a task word in a language's catalogue (`ui`), else in English, with `{name}` parameters filled */
export function taskText(ui: Record<string, string> | undefined, id: string, params?: Record<string, unknown>): string {
  const t = ui?.[id] ?? EN.get(id) ?? id;
  return params ? t.replace(/\{(\w+)\}/g, (m, k) => (k in params && params[k] != null ? String(params[k]) : m)) : t;
}

/** the name of a journey score in the respondent's language: −2 "Very negative" … (7 points: "Slightly", "Quite", "Extremely") */
export function journeyScoreText(ui: Record<string, string> | undefined, score: number, half: number): string {
  if (score === 0) return taskText(ui, "journey_neutral");
  return taskText(ui, `journey_${half === 3 ? 7 : 5}_${score < 0 ? "neg" : "pos"}${Math.min(Math.abs(score), half)}`);
}
