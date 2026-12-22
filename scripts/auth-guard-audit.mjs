/**
 * STATIC AUDIT — every API handler is behind the gate.
 *
 * The realistic long-term failure of an authorization layer is not that the
 * gate is wrong. It is that somebody adds a route in six months and forgets to
 * call it — and nothing fails, because an ungated route works perfectly. It
 * just works for everybody.
 *
 * So this walks every exported HTTP handler in the Studio's API and asserts
 * that its FIRST statement is a guard call. It is a lint, not a test of
 * behaviour, and that is exactly why it is worth having: a behavioural test
 * only covers the routes someone thought to write a test for.
 *
 *   node scripts/auth-guard-audit.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = "apps/studio/app/api";
/* requireApiKey (P2-13): the public API's gate — a bearer key resolved to its owner, who is then held to requireProjectFor */
/*
 * `requireDraftRight` (P7, co-editing) is a guard for ONE handler: the draft autosave. It lets a second editor write
 * beside the lock holder when the project's owner has switched co-editing on, which is safe only because that
 * write is refused by its revision when stale and then reconciled. No other write has that property, so the audit
 * fails any other handler that uses it (DRAFT_RIGHT_ONLY below).
 */
const GUARDS = ["requireUser", "requireProject", "requireProjectFor", "requireEditRight", "requireEditRightFor", "requireDraftRight", "requireAdmin", "requireApiKey"];
const DRAFT_RIGHT_ONLY = "surveys/[id]/draft/route.ts PUT";

/**
 * SHARED GATES — helpers in `lib/` that several routes call instead of a
 * guard directly, because they add a decision the guard does not know about
 * (is the AI provider configured? is there a translation adapter? is this a
 * database-less installation?). Each is honoured only if its OWN source calls
 * a real guard — checked below, so a gate that stops calling `requireUser`
 * stops counting on the next run. The FAKE-provider carve-out inside the AI
 * and translation gates (a sandbox may call a free, deterministic provider
 * without a session) is documented in each file.
 */
const LIB_GATES = {
  requireAiCaller: "lib/aiGate.ts",
  requireTranslationCaller: "lib/translationGate.ts",
  requireTranslationSession: "lib/translationGate.ts",
  requireTranslationUser: "lib/translationGate.ts",
  requireBillingAdmin: "lib/billingAdmin.ts",
};

/**
 * Routes that are deliberately public, with the reason.
 *
 * Every entry here is a decision, not an omission — an unauthenticated caller
 * must be able to sign in, create an account and ask for a password reset, and
 * none of those can require a session to work.
 */
const PUBLIC = {
  "auth/login/route.ts": "signing in cannot require being signed in; it throttles and audits instead",
  "auth/signup/route.ts": "creating an account cannot require an account",
  "auth/password/route.ts": "a password reset is for people who cannot sign in; answers identically for unknown addresses",
  "auth/logout/route.ts": "signing out must never fail, including from an already-dead session",
  "auth/heartbeat/route.ts": "validates the session cookie itself and answers 401 without the guard's shape",
  "auth/verify/route.ts":
    "asked by someone who cannot sign in yet: opening the mailed link (a 32-byte token, stored only as a hash, "
    + "one answer for every link that is not good) makes a pending account usable and signs nobody in; asking "
    + "for the link again needs the account's password and answers the same sentence whatever happened",
  "auth/workspace-invite/route.ts":
    "asked by an invited person before they have an account or have signed in: the token from the mailed link "
    + "(32 random bytes, stored only as a hash) is the credential. With it, it says which workspace invited which "
    + "address; without it, nothing. It changes nothing: accepting is /api/workspace/join, which needs a session",
  "auth/sso/start/route.ts":
    "asked by someone who is not signed in yet: given an e-mail address it answers whether that address's domain "
    + "signs in through a workspace's identity provider, and where. It reads only which workspace has verified a "
    + "domain and whether its single sign-on is on, answers the same `{ sso: false }` for every reason there is "
    + "none, and signs nobody in",
  "auth/sso/callback/route.ts":
    "the request that creates the session, so it cannot require one. It is authenticated by the sealed attempt "
    + "cookie this browser was given when it left for the provider (ten minutes, sealed with the server's key) "
    + "together with the provider's signed answer, checked against that attempt's own state, nonce and PKCE "
    + "verifier before anything is read or written. A test sign-in additionally requires the administrator who "
    + "started it to be signed in still (`userForSession`)",
  "csp-report/route.ts": "the browser reports a Content-Security-Policy violation without credentials, often from the login page; it stores nothing, reads 8 KB at most and logs at most 20 short lines a minute (security plan P0 item 5)",
  "health/route.ts": "uptime monitors and the synthetic check have no account (P1-13); it answers only check names, ok and timings — no data, no configuration values",
  "localization/export/route.ts":
    "a pure transform of the document in the request body into a spreadsheet: reads no data, spends no provider, keeps nothing",
  "localization/import/route.ts":
    "a pure parse of the uploaded spreadsheet into rows the client applies to its own draft: reads no data, keeps nothing",
  "share/[token]/route.ts":
    "a report share link is given to people with no account: the TOKEN is the credential, resolved by the "
    + "security-definer function `rescript_resolve_share`, which applies expiry, revocation, password and "
    + "permission in the database. A session guard here would make the feature impossible",
  "share/[token]/ask/route.ts":
    "asked by the same people the share link is for, with the same credential: its first call is `resolveShare`, "
    + "the gate the share route itself uses (token, expiry, revocation, allow-list, password), and it answers only "
    + "from the published snapshot that gate returns, restricted to what this viewer may see",
  "share/[token]/reviews/route.ts":
    "a client's comments and approvals on a shared report: each handler's first call is `resolveShare`, the share "
    + "link's own gate (token, expiry, revocation, allow-list, password). Reading the thread and writing both then "
    + "require the signed-in user that gate resolved; an approval also requires a link addressed to named people",
  "cron/media-delivery/route.ts":
    "the scheduler has no session and never will: Vercel Cron calls this with a bearer token, checked against "
    + "CRON_SECRET by `timingSafeEqual` in the handler's first statement, and the route REFUSES EVERYTHING when "
    + "that variable is unset. Not exempt from authentication — authenticated by a different credential",
  "surveys/[id]/audio/route.ts":
    "RETIRED: a three-line handler that answers 410 and nothing else. It reads no request, opens no client "
    + "and names no project — audio now uploads straight to storage through media/{ticket,parts,confirm}, "
    + "which is guarded. Kept only so a stale tab gets a sentence instead of a 404, and guarding it would "
    + "mean a signed-out stale tab gets 401 instead of the explanation",
  "cron/unverified-accounts/route.ts":
    "the nightly removal of accounts that never confirmed their e-mail address: the same bearer-token credential "
    + "as the other scheduled jobs, checked against CRON_SECRET by `timingSafeEqual` in each handler's first "
    + "statement, refusing everything when the variable is unset. It acts on no project and for no person",
  "cron/sso-domains/route.ts":
    "the daily check of the e-mail domains claimed for single sign-on: the same bearer-token credential as the "
    + "media job, checked against CRON_SECRET by `timingSafeEqual` in each handler's first statement, refusing "
    + "everything when the variable is unset. It looks every workspace's claims up in DNS, so there is no project "
    + "to gate on, and no session, because a scheduler has none",
  "cron/analysis-runs/route.ts":
    "the hourly analysis-plan job: the same bearer-token credential as the media job, checked against CRON_SECRET by "
    + "`timingSafeEqual` in each handler's first statement, refusing everything when the variable is unset. It runs "
    + "every planned survey's milestones, so there is no single project to gate on — and a scheduler has no session",
  "cron/story-renders/route.ts":
    "advances story-report video exports in the background: the same bearer-token credential as the media job, checked "
    + "against CRON_SECRET by `timingSafeEqual` in each handler's first statement, refusing everything when it is unset. "
    + "It touches only queued exports whose lease has lapsed, so there is no project to gate on — and no session",
  "cron/definition-store/route.ts":
    "copies published survey versions into the definition store (scale step 4, migration 0112): the same bearer-token "
    + "credential as the media job, checked against CRON_SECRET by `timingSafeEqual` in each handler's first statement and "
    + "again in run(), refusing everything when it is unset. It copies every database's uncopied versions by a fixed rule, "
    + "so there is no project to gate on — and no session, because a scheduler has none",
  "cron/housekeeping/route.ts":
    "the weekly retention sweep (migration 0058): the same bearer-token credential as the media job, checked against "
    + "CRON_SECRET by `timingSafeEqual` in each handler's first statement, refusing everything when it is unset. It deletes "
    + "only expired or aged rows by a fixed rule, so there is no project to gate on — and no session",
  "cron/billing-reservations/route.ts":
    "the same bearer-token credential as the media job, checked the same way in the handler's first statement. "
    + "It releases reservations whose TTL has passed and touches nothing a caller could name, so there is no "
    + "project to gate on — and no session, because a scheduler has none",
  "cron/notifications/route.ts":
    "alert retries and digests (0072, G3): the same bearer-token credential as the media job, checked against CRON_SECRET by "
    + "`timingSafeEqual` in each handler's first statement, refusing everything when it is unset. It sends what the delivery "
    + "log says is due, across every organisation, so there is no project to gate on — and no session",
  "cron/portal-reminders/route.ts":
    "respondent portal reminders (phase 6, 2026-11-20): the same bearer-token credential as the other jobs, checked against CRON_SECRET by "
    + "`timingSafeEqual` in each handler's first statement, refusing everything when it is unset. It tells enrolled respondents of live "
    + "surveys that an assessment is due or closing, across every organisation, so there is no project to gate on — and no session",
  "portal-mail/route.ts":
    "password-reset mail for the respondent portal (phase 1, 2026-11-20), handed over by the respondent runtime: not a person and no "
    + "session. Authenticated by an HMAC-SHA256 signature (t=…,v1=…, five-minute window) over the raw body with a sub-key of "
    + "INTEGRATIONS_SECRET_KEY, checked in the handler's first statement and refusing everything when the key is unset. It can "
    + "only send the fixed reset text with a /portal/reset link, so there is no project to gate on",
  "notify/ingest/route.ts":
    "events from the respondent runtime (0072, G3): not a person and no session. Authenticated by an HMAC-SHA256 signature "
    + "(t=…,v1=…, five-minute window) over the raw body with a sub-key of INTEGRATIONS_SECRET_KEY, checked in the handler's "
    + "first statement and refusing everything when the key is unset; only on the database-less fake-provider sandbox "
    + "(never production) does it accept the runtime's forwarded sandbox events unsigned",
  "cron/intelligent-tasks/route.ts":
    "continues a long Intelligent Mode generation whose browser went away (the durable task rows): the same "
    + "bearer-token credential as the media job, checked against CRON_SECRET by `timingSafeEqual` in each handler's "
    + "first statement and again in run(), refusing everything when it is unset. It sweeps tasks across every survey, "
    + "so there is no project to gate on — and no session, because a scheduler has none",
  "cron/expire-partials/route.ts":
    "marks in_progress responses idle past their survey's window as abandoned (RUNTIME-07): the same bearer-token "
    + "credential as the media job, checked against CRON_SECRET by `timingSafeEqual` in each handler's first statement, "
    + "refusing everything when it is unset. It sweeps every survey, so there is no project to gate on — and no session",
  "book/[token]/route.ts":
    "an interview invitee's booking link (Q6, migration 0107): the invitee has no account and never will. The TOKEN in the "
    + "invitation email is the credential — 32 random bytes, only its SHA-256 stored — looked up before anything else; an "
    + "unknown token gets one fixed 404 sentence. It returns only the study title, open times and the holder's own booking",
  "cron/ip-ranges/route.ts":
    "F2 (0117): the daily refresh of the published datacenter and Tor address lists: the same bearer-token credential as the "
    + "media job, checked against CRON_SECRET by `timingSafeEqual` in each handler's first statement, refusing everything when it "
    + "is unset. It reads public lists and writes platform-wide ranges; nothing about a person or a project.",
  "cron/qual-scheduling/route.ts":
    "interview reminders (Q6, migration 0107): the same bearer-token credential as the other jobs, checked against CRON_SECRET by "
    + "`timingSafeEqual` in each handler's first statement, refusing everything when it is unset. It reminds booked invitees "
    + "across every organisation, so there is no project to gate on — and no session",
  "cron/report-schedules/route.ts":
    "scheduled reports and metric alerts (R5/R6, migration 0110): the same bearer-token credential as the other jobs, checked against "
    + "CRON_SECRET by `timingSafeEqual` in each handler's first statement, refusing everything when it is unset. It runs the due "
    + "schedules of every organisation, each claimed before it runs, so there is no project to gate on — and no session",
  "webhooks/vendors/[vendor]/route.ts":
    "vendor event deliveries (0086): not a person and no session, and the sender is the public internet. "
    + "Authenticated by the vendor's own HMAC signature over the RAW body plus its signed timestamp, checked "
    + "before the body is parsed and refusing everything when no secret is configured. A delivery that fails "
    + "verification is STORED AND QUARANTINED rather than acted on or dropped, because an endpoint that "
    + "discards what it cannot verify hides both an attacker probing it and an integration nobody finished "
    + "configuring. De-duplication is a unique index in the database, not a check in this handler",
  "cron/fraud-intelligence/route.ts":
    "the hourly cross-arrival pass (0085): the fraud network graph, vendor quality from real outcomes, project "
    + "forecasts, and the detector's own evaluation. The same bearer-token credential as the media job, checked "
    + "against CRON_SECRET by `timingSafeEqual` in each handler's first statement and again in run(), refusing "
    + "everything when it is unset. It sweeps every organisation that has identity data, so there is no project "
    + "to gate on and no session. It OPENS cases and never resolves, refuses or voids anything — every finding "
    + "waits for a human in the Fraud Intelligence Centre",
  "cron/model-jobs/route.ts":
    "continues HB / latent-class / SEM model runs nobody's page is driving (P2-14): the same bearer-token credential as "
    + "the media job, checked against CRON_SECRET by `timingSafeEqual` in each handler's first statement, refusing "
    + "everything when it is unset. It touches only running jobs whose lease has lapsed — no project to gate on, no session",
  "cron/qual-jobs/route.ts":
    "the five-minute qualitative-jobs continuation (platform audit 2026-11-05): auto-coding jobs that no open page "
    + "is driving. The same bearer-token credential as the media job, checked against CRON_SECRET by "
    + "`timingSafeEqual` in each handler's first statement and again in run(), refusing everything when it is "
    + "unset. Each job is advanced only under `backgroundContextFor` — the author's standing on the project, the "
    + "platform's own key, the wallet's room — exactly as a durable Intelligent Mode task is",
  "cron/quality-assess/route.ts":
    "the five-minute quality sweep (Intelligent Mode IM1, 2026-11-06): finished responses the save route could not "
    + "assess. The same bearer-token credential as the media job, checked against CRON_SECRET by `timingSafeEqual` "
    + "in each handler's first statement, refusing everything when it is unset. It writes only the `quality` "
    + "assessment columns, with the definition the session ran and only where that definition has quality checks on; "
    + "no model is called and no review decision is made",
};

/**
 * ROUTERS — one handler, many actions, each with its own guard.
 *
 * The analytics module is one route file with a path-based router behind it:
 * `GET .../analyses/<id>` and `GET .../variables` are different actions
 * needing different capabilities, so the guard cannot be the handler's first
 * statement — it belongs inside the branch that knows which action was asked
 * for. Splitting the file into thirty routes to satisfy a lint would be the
 * lint choosing the architecture.
 *
 * So a router is held to a DIFFERENT and arguably stronger rule, checked
 * below: no QUERY may be issued before the first guard call. Constructing a
 * client is not access; `db.from(...)` and `.rpc(...)` are, and neither may
 * happen on an unauthorized request.
 */
const ROUTERS = {
  "surveys/[id]/analytics/[[...path]]/route.ts":
    "path-based router: each action guards with the analytics capability it needs",
};

/**
 * Handlers that must read the request body BEFORE guarding, with the reason.
 *
 * One route, and it is a real constraint rather than an oversight: the
 * project-configuration PATCH chooses its capability FROM the payload —
 * changing the freeze switch needs `project.lock_settings`, changing a due
 * date needs `survey.edit` — so it cannot know which guard to call until it
 * has seen which fields are being written. Parsing JSON is not access, and
 * the same no-query-before-the-guard rule is applied to these.
 */
const BODY_FIRST = {
  "surveys/[id]/config/route.ts PATCH":
    "the capability depends on which fields the payload changes, so the body decides which guard to call",
  "surveys/[id]/billing/route.ts GET":
    "the /sandbox fixture (id \"sandbox\") has no database row and is served from the in-memory meter without a session; every real id goes through requireProject(billing.read)",
  "surveys/[id]/billing/route.ts POST":
    "the body is validated first (action, amount, reason) and the sandbox id answered from memory; every real id goes through requireProject(billing.request_credits)",
  "surveys/[id]/respondents/route.ts GET":
    "the id \"sandbox\" is answered from an in-memory list ONLY where peopleSandboxAllowed says so — no database configured and not production (lib/respondentIntake.ts) — so the add-people walk can be driven in a browser (scripts/people-intake-test.mjs); every real id goes through requireProject before anything is read",
  "surveys/[id]/respondents/route.ts POST":
    "the id \"sandbox\" is answered from an in-memory list ONLY where peopleSandboxAllowed says so — no database configured and not production (lib/respondentIntake.ts) — so the add-people walk can be driven in a browser (scripts/people-intake-test.mjs); every real id goes through requireProject(deploy.manage) before the body is parsed",
  "surveys/[id]/respondents/route.ts PATCH":
    "the id \"sandbox\" is answered from an in-memory list ONLY where peopleSandboxAllowed says so — no database configured and not production (lib/respondentIntake.ts) — so the add-people walk can be driven in a browser (scripts/people-intake-test.mjs); every real id goes through requireProject(deploy.manage)",
  "surveys/[id]/respondents/template/route.ts GET":
    "the template is a fixed file with no project data in it; the id \"sandbox\" is answered from an in-memory list ONLY where peopleSandboxAllowed says so — no database configured and not production (lib/respondentIntake.ts) — so the add-people walk can be driven in a browser (scripts/people-intake-test.mjs); every real id goes through requireProject(project.read)",
  "surveys/[id]/portal/route.ts GET":
    "only the query string (limit, offset, list) is read before the guard; the id \"sandbox\" is answered from an in-memory list ONLY where peopleSandboxAllowed says so — no database configured and not production (lib/respondentIntake.ts) — so the add-people walk can be driven in a browser (scripts/people-intake-test.mjs); every real id goes through requireProject(responses.read)",
  "surveys/[id]/portal/route.ts POST":
    "the id \"sandbox\" is answered from an in-memory list ONLY where peopleSandboxAllowed says so — no database configured and not production (lib/respondentIntake.ts) — so the add-people walk can be driven in a browser (scripts/people-intake-test.mjs); every real id goes through requireProject(deploy.manage) before the body is parsed",
  "translation/status/route.ts GET":
    "reports only whether a provider is configured — never a key; the FAKE provider answers without a session so the sandbox tab can render",
  "auth/handoff/route.ts GET":
    "it MINTS a credential, so it refuses malformed and non-allowlisted callers before it will look at a "
    + "session at all: sec-fetch-dest, then the origin allowlist, then requireUser. Nothing is read and "
    + "nothing is issued in front of the guard — the statements before it only reject",
};

/**
 * OWNER LOOKUP — the URL names a resource, not the project that owns it.
 *
 * `/api/media/<object id>` cannot guard first, and no amount of restructuring
 * will change that: the capability to require and the survey to require it on
 * are properties of the ROW, so the row has to be read to find out which
 * guard to call. Telling this route to "guard first" would mean guessing, and
 * the guess that satisfies a lint is `requireUser` — strictly weaker than the
 * project gate it actually applies.
 *
 * So these are held to a THIRD rule, narrower than BODY_FIRST's, checked
 * below:
 *
 *   1. every query before the guard is a `.from()` on the ONE table declared
 *      here — no `.rpc()`, no second table, no join to anything else;
 *   2. anything returned to the caller before the guard is an `{ error }`
 *      shape, so a caller who is refused learns only that the object is not
 *      there.
 *
 * Together those say: the handler may look up who owns the thing, and may
 * say "no such thing", and may do nothing else.
 */
const OWNER_LOOKUP = {
  "media/[...path]/route.ts GET": {
    table: "media_objects",
    why:
      "the URL names an OBJECT. Which survey owns it — and whether it is a shared library asset, gated on "
      + "the customer instead — is in the row, so the row must be read before the right guard can be chosen. "
      + "The lookup selects six columns, returns none of them, and no signed URL is minted in front of it",
  },
};

/**
 * THE SECOND RULE, added for P0-6 and P0-7.
 *
 * A capability check alone is not enough to accept a change to the survey.
 * §16 of the original spec and the P0 list both state the condition three
 * ways over: current user == locked_by_user_id AND current session ==
 * locked_by_session_id AND the lock is still valid. `requireProject(…,
 * "survey.edit")` answers only the first third of that, so a handler that
 * mutates the definition behind it would accept two editors' writes and lose
 * one of them — which is P0-6 — while looking perfectly guarded to the
 * original version of this audit.
 *
 * So: any handler that asks for one of these capabilities must go through
 * `requireEditRight`.
 */
const LOCKED_CAPABILITIES = ["survey.edit", "survey.save_version"];

/**
 * Capabilities deliberately guarded by ROLE ALONE, with the reason.
 *
 * Not an oversight, and worth stating so the next person does not "fix" it.
 * The edit lock exists to stop two people overwriting one DOCUMENT — the
 * survey definition. It is the wrong instrument for anything else, and
 * applying it everywhere would mean a deployment manager could not publish
 * while a programmer had the questions open, which is precisely the
 * separation of duties §11 asks for.
 */
const CAPABILITY_ONLY = {
  "responses.manage":
    "response data is not the survey document: concurrent changes to different rows are not a lost update, "
    + "and purging test data must not require taking editing away from a colleague",
  "deploy.manage":
    "a deployment manager holds no editing capability at all (§11), so they can never hold the lock — "
    + "requiring it would leave the role unable to do its only job",
};

/**
 * Handlers that ask for a locked capability but are exempt, with the reason.
 *
 * One route, and it is a judgement rather than a gap. `quality_profiles` is a
 * WORKSPACE-level library of reusable quality settings, keyed by
 * (customer_id, name) and shared across every project. It borrows
 * `survey.edit` on some project as a proxy for "may configure quality", which
 * correctly refuses a viewer or a reviewer — so P0-7 is closed here — but the
 * row it writes belongs to no survey's definition. Requiring a particular
 * survey's edit lock to save a reusable profile would be arbitrary (which
 * survey?) and a regression in the quality workflow.
 */
const LOCK_EXEMPT = {
  "surveys/[id]/quality/profiles/route.ts POST":
    "writes a workspace-level reusable profile, not the survey definition",
  "surveys/[id]/quality/profiles/route.ts DELETE":
    "deletes a workspace-level reusable profile, scoped to the caller's own workspace",
  "surveys/[id]/tests/route.ts POST":
    "runs and edits the QA test suite (\u00a755/\u00a756), which is not the questionnaire. Needing to take editing "
    + "away from a colleague in order to check whether their change broke path C would defeat the point of "
    + "having a regression suite — and a run writes only its own result rows",
  "surveys/[id]/quotas/audit/route.ts POST":
    "writes an audit_logs row and nothing else — the quota change itself went through the ordinary "
    + "definition autosave, which does hold the lock. Requiring it here would mean an editor who has "
    + "since lost the lock cannot record what they already changed",
  "surveys/[id]/sample-sources/route.ts POST":
    "declares a supplier in public.sample_sources — a row in a table, not a change to the questionnaire",
  "surveys/[id]/sample-sources/route.ts DELETE":
    "removes a declared supplier; the responses that cite it keep their provenance either way",
  "surveys/[id]/brand-guide/route.ts POST":
    "reads an uploaded brand-guidelines PDF in memory and returns colour strings, role words and typeface names for "
    + "the client's palette generator; it writes nothing — no survey, no table, no file — so taking the edit lock "
    + "from a colleague would buy nothing (IM8, the same reason as brand-scrape)",
  "surveys/[id]/brand-scrape/route.ts POST":
    "reads a public web page and returns colour strings and at most one image URL for the client's palette generator; "
    + "it writes nothing — no survey, no table — so taking the edit lock from a colleague would buy nothing",
  "surveys/[id]/themes/route.ts POST":
    "saves a workspace theme in public.themes, shared across projects — a theme is COPIED into a "
    + "definition when applied, never referenced, so saving one changes no survey",
  "surveys/[id]/themes/route.ts DELETE":
    "deletes a workspace theme; surveys already using it are unaffected because they hold their own copy",
  "surveys/[id]/config/route.ts PATCH":
    "records the project's client, manager, fieldwork dates and deadline (\u00a760). Recording a deadline "
    + "is not an act of authorship on the questionnaire, and blocking it behind a colleague's edit lock "
    + "would stop a project manager doing their job",
  "copilot/tasks/route.ts POST":
    "plans a non-trivial copilot request into task rows (intelligent_tasks / intelligent_steps, migration 0074) under "
    + "survey.edit — the same capability the turn route bills under. A task is a plan and its step outputs; the "
    + "definition is never written here: the result is applied by the page through the ordinary review → Apply, "
    + "which holds the lock (execution engine, 2026-10-29)",
  "copilot/tasks/[id]/[action]/route.ts POST":
    "advances, pauses, resumes, retries or cancels task rows (intelligent_steps) under survey.edit — a slice runs "
    + "model calls under the caller's own meter and commits step outputs to the task's rows; the survey definition "
    + "is never written here, so a colleague's edit lock would buy nothing (execution engine, 2026-10-29)",
  "copilot/workflow/route.ts POST":
    "reads the research workflow (project.read) and, with setMode, records the project's AI execution choice "
    + "in surveys.settings — the same project-configuration bag the config route writes under survey.edit, "
    + "not the questionnaire; the definition is never written here (Research Engine audit, Phase 6)",
};

const files = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry === "route.ts") files.push(full);
  }
})(ROOT);
files.sort();

const VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
let checked = 0;
const failures = [];
const exempt = [];
const lockExempt = [];
const capabilityOnly = [];
const routed = [];

for (const file of files) {
  const rel = relative(ROOT, file);
  const src = readFileSync(file, "utf8");

  if (PUBLIC[rel]) {
    exempt.push(`${rel} — ${PUBLIC[rel]}`);
    continue;
  }

  for (const verb of VERBS) {
    /* a handler wrapped by observed() (P1-13: errors reported) is still that handler */
    const re = new RegExp(`export async function ${verb}\\s*\\(|export const ${verb} = observed\\(async function ${verb}\\s*\\(`, "g");
    const m = re.exec(src);
    if (!m) continue;
    checked++;

    /*
     * The handler body, found by depth counting rather than a regex.
     *
     * The parameter list has to be walked past FIRST: `(req: NextRequest, {
     * params }: { params: { id: string } })` contains braces, so reaching for
     * the next `{` after the function name reads the destructuring pattern as
     * the body and every handler looks unguarded. Close the parens, then open
     * the block.
     */
    let paren = 1, afterParams = m.index + m[0].length;
    while (paren > 0 && afterParams < src.length) {
      if (src[afterParams] === "(") paren++;
      else if (src[afterParams] === ")") paren--;
      afterParams++;
    }
    const open = src.indexOf("{", afterParams);
    let depth = 0, end = open;
    for (let i = open; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") { depth--; if (depth === 0) { end = i; break; } }
    }
    const body = src.slice(open + 1, end);

    /*
     * A DELEGATE COUNTS AS A GUARD IF IT DEMONSTRABLY CALLS ONE.
     *
     * The analytics router wraps `requireProject` in a one-line local helper
     * so that thirty branches do not each repeat the argument list. Refusing
     * to see through that would have left the platform's largest route file
     * unaudited, which is the opposite of what this script is for — and
     * simply adding "gate" to the guard list would let any function called
     * `gate` satisfy the audit by name alone.
     *
     * So the file is read for local helpers whose own body calls a real
     * guard, and only those names are honoured. A helper renamed, or emptied
     * out, stops counting immediately.
     */
    const delegates = [...src.matchAll(/(?:async\s+function|const)\s+(\w+)\s*(?:=\s*async\s*)?\(/g)]
      .map((dm) => {
        const from = dm.index ?? 0;
        const nextDecl = src.slice(from + dm[0].length).search(/\n(?:export\s+)?(?:async\s+function|const|function)\s/);
        const scope = src.slice(from, nextDecl === -1 ? src.length : from + dm[0].length + nextDecl);
        return GUARDS.some((g) => scope.includes(`${g}(`)) ? dm[1] : null;
      })
      .filter((n) => n && !VERBS.includes(n));

    const libGates = Object.entries(LIB_GATES).filter(([, file]) => {
      try { return GUARDS.some((g) => readFileSync(join("apps/studio", file), "utf8").includes(`${g}(`)); } catch { return false; }
    }).map(([name]) => name);
    /* the guard called FIRST (a route may call two: requireApiKey, then requireProjectFor on the key's owner) */
    const guard = [...GUARDS, ...delegates, ...libGates].filter((g) => body.includes(`${g}(`)).sort((a, b) => body.indexOf(`${a}(`) - body.indexOf(`${b}(`))[0];
    if (!guard) {
      failures.push(`${rel} ${verb} — NO GUARD CALL`);
      continue;
    }

    /*
     * The guard must come FIRST. A handler that reads the body, touches the
     * database, or decides anything before authorizing has already acted on
     * an unauthenticated request — and "it returns 401 eventually" is not the
     * same as "it did nothing".
     *
     * Two shapes cannot satisfy that literally and are held to the
     * no-query-before-the-guard rule instead: a ROUTER, whose guard belongs
     * in the branch that knows which action was asked for, and a handler
     * whose capability is decided BY the payload. Both are declared above
     * with a reason, and both are checked more strictly than the ordering
     * rule can be — a query is access, a JSON parse and an env read are not.
     */
    const guardAt = body.indexOf(`${guard}(`);
    const before = body.slice(0, guardAt);
    /*
     * Next.js 15 hands a route its path parameters as a Promise (2026-12-13), so every handler with a parameter
     * begins `const params = await paramsPromise;`. That line reads the request's own address and nothing else —
     * no database, no body — so it is not something that "runs before the guard" in the sense this rule means.
     * Only that exact line is taken out; anything else in front of the guard is still judged.
     */
    const strippedBefore = before
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "")
      .trim()
      .replace(/^const params = await paramsPromise;\s*/, "");
    const ownerLookup = OWNER_LOOKUP[`${rel} ${verb}`];
    if (ownerLookup) {
      /* 1. one table, by name, and never an rpc */
      const reads = [...before.matchAll(/\.\s*(from|rpc)\s*\(\s*["'`]([^"'`]+)["'`]/g)];
      const stray = reads.filter((m) => m[1] !== "from" || m[2] !== ownerLookup.table);
      if (stray.length) {
        failures.push(
          `${rel} ${verb} — may read only ${ownerLookup.table} before its guard, but reads ` +
          stray.map((m) => `${m[1]}(${m[2]})`).join(", "),
        );
        continue;
      }
      /* 2. nothing but an { error } may reach the caller in front of the guard */
      const leaks = [...before.matchAll(/NextResponse\.json\(\s*\{([^}]*)\}/g)]
        .filter((m) => !/^\s*error\s*:/.test(m[1]));
      if (leaks.length) {
        failures.push(
          `${rel} ${verb} — returns something other than an { error } before its guard: ` +
          JSON.stringify(leaks[0][0].slice(0, 60)),
        );
        continue;
      }
      routed.push(`${rel} ${verb} — ${ownerLookup.why}`);
    } else {
    const exemptFromOrder = ROUTERS[rel] ?? BODY_FIRST[`${rel} ${verb}`];
    if (exemptFromOrder) {
      const QUERY = /\.\s*(?:from|rpc)\s*\(/;
      const early = QUERY.exec(before);
      if (early) {
        failures.push(
          `${rel} ${verb} — queries the database before its first guard call (${JSON.stringify(before.slice(Math.max(0, early.index - 40), early.index + 30).trim())})`,
        );
        continue;
      }
      routed.push(`${rel} ${verb} — ${exemptFromOrder}`);
    } else {
      // only a declaration of the guard's own result may precede it
      const preambleOk = strippedBefore === "" || /^const\s+\w+\s*=\s*await\s*$/.test(strippedBefore);
      if (!preambleOk) {
        failures.push(`${rel} ${verb} — guard is not the first statement; ${JSON.stringify(strippedBefore.slice(0, 90))} runs first`);
        continue;
      }
    }
    }

    // and its refusal must be returned, not discarded
    // a shared gate answers { ok: false, response } and the route must return that response
    const gateRefusalReturned = libGates.includes(guard) && /if\s*\(!\w+\.ok\)\s*return\s+\w+\.response/.test(body);
    if (!/isFailure\s*\(/.test(body) && !gateRefusalReturned) {
      failures.push(`${rel} ${verb} — calls ${guard} but never checks isFailure(), so a refusal is ignored`);
      continue;
    }

    /*
     * P0-6 / P0-7: capability is not enough for a change to the survey.
     *
     * Only non-GET handlers are asked this. A GET that reads with
     * `survey.edit` is answering "may this person edit?", which is a question
     * about capability and has nothing to do with who currently holds the
     * lock.
     */
    if (/requireDraftRight\s*\(/.test(body) && `${rel} ${verb}` !== DRAFT_RIGHT_ONLY) {
      failures.push(`${rel} ${verb} — uses requireDraftRight, which lets a co-editor write without the lock: only the revision-guarded draft save may (P7)`);
      continue;
    }
    const asksForLocked = LOCKED_CAPABILITIES.filter((c) => body.includes(`"${c}"`));
    const usesEditRight = /requireEditRight(For)?\s*\(/.test(body);
    const exemptKey = `${rel} ${verb}`;
    if (verb !== "GET" && asksForLocked.length && !usesEditRight) {
      if (LOCK_EXEMPT[exemptKey]) {
        lockExempt.push(`${exemptKey} — ${LOCK_EXEMPT[exemptKey]}`);
      } else {
        failures.push(
          `${rel} ${verb} — asks for ${asksForLocked.join(", ")} but never calls requireEditRight, `
          + "so it would accept a write from an editor who does not hold the lock (P0-6)",
        );
        continue;
      }
    }

    // which write capabilities this handler guards by role alone, reported so
    // the shape of the whole surface is visible rather than assumed
    for (const [cap, why] of Object.entries(CAPABILITY_ONLY)) {
      if (verb !== "GET" && body.includes(`"${cap}"`) && !usesEditRight) {
        capabilityOnly.push(`${exemptKey} — ${cap}: ${why}`);
      }
    }

    const viaDelegate = !GUARDS.includes(guard);
    console.log(
      `  ok   ${rel} ${verb} — ${guard}${viaDelegate ? "() → a real guard" : ""}`
      + `${usesEditRight && verb !== "GET" ? " + edit lock" : ""}`,
    );
  }
}

console.log(`\nDeliberately public (${exempt.length}):`);
for (const e of exempt) console.log(`  · ${e}`);

if (capabilityOnly.length) {
  console.log(`\nWrite handlers guarded by role alone, by design (${capabilityOnly.length}):`);
  for (const e of capabilityOnly) console.log(`  · ${e}`);
}
if (routed.length) {
  console.log(`\nGuarded inside the branch, not on the first line (${routed.length}):`);
  for (const e of routed) console.log(`  · ${e}`);
}
if (lockExempt.length) {
  console.log(`\nExempt from the edit-lock rule, with a stated reason (${lockExempt.length}):`);
  for (const e of lockExempt) console.log(`  · ${e}`);
}


/* ============================================================ server pages */

/*
 * THE CLASS THIS AUDIT USED TO MISS ENTIRELY.
 *
 * It walked route handlers and reported "137 of 137 guarded", which was true
 * and was not the whole surface. `/studio/[id]` is a server component: it
 * queried with the service-role client and rendered a complete questionnaire
 * — questions, logic, quotas, the unsaved draft — to anyone holding any
 * session cookie, because the middleware at the edge has no database and can
 * only see that a cookie exists.
 *
 * So every SERVER-rendered page (no "use client") that reads data must call a
 * gate. A page that renders no data of its own is exempt by stated reason,
 * the same way a public route is.
 */
const PAGE_ROOT = "apps/studio/app";
const PUBLIC_PAGES = {
  "layout.tsx": "the application shell: renders no project or account data",
  "login/page.tsx": "signing in cannot require being signed in",
  "docs/page.tsx": "the public developer documentation (Phase 7): markdown files shipped with the app, read from disk, no database, no account",
  "docs/[slug]/page.tsx": "the public developer documentation (Phase 7): one shipped markdown file by slug (validated against [a-z0-9-]), no database, no account",
  "sandbox/overview/page.tsx": "the sandbox's project overview: renders the client component for the id \"sandbox\" only, which reads /api/surveys/sandbox/overview — a route that answers nothing without a session; no database, no service role",
};
const PAGE_GUARDS = ["projectPageGate", "adminPageGate", "requireUser", "requireProject", "userForSession"];

const pageFiles = [];
(function walkPages(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) { if (entry !== "api") walkPages(full); }
    else if (entry === "page.tsx" || entry === "layout.tsx") pageFiles.push(full);
  }
})(PAGE_ROOT);
pageFiles.sort();

console.log("\nSERVER-RENDERED PAGES");
let pagesChecked = 0;
for (const file of pageFiles) {
  const rel = relative(PAGE_ROOT, file);
  const src = readFileSync(file, "utf8");
  /* a client component fetches from the guarded API; it holds no service key */
  if (/^\s*["']use client["']/m.test(src.split("\n").slice(0, 3).join("\n"))) continue;

  if (PUBLIC_PAGES[rel]) { exempt.push(`${rel} — ${PUBLIC_PAGES[rel]}`); continue; }
  pagesChecked++;
  checked++;

  const guard = PAGE_GUARDS.find((g) => new RegExp(`\\b${g}\\s*\\(`).test(src));
  if (!guard) {
    failures.push(`${rel} — SERVER PAGE WITH NO GUARD CALL (it can read with the service role)`);
    console.log(`  FAIL ${rel} — no guard call`);
    continue;
  }
  /*
   * And it must gate BEFORE it reads. A guard that runs after the query has
   * already fetched the questionnaire has not protected anything.
   */
  const guardAt = src.search(new RegExp(`\\b${guard}\\s*\\(`));
  const readAt = src.search(/\bsupabaseAdmin\s*\(|\bsupabaseService\s*\(/);
  if (readAt !== -1 && readAt < guardAt) {
    failures.push(`${rel} — reads the database BEFORE ${guard}`);
    console.log(`  FAIL ${rel} — reads before it gates`);
    continue;
  }
  console.log(`  ok   ${rel} — ${guard}, before any read`);
}
console.log(`  (${pagesChecked} server page${pagesChecked === 1 ? "" : "s"} checked)`);

console.log(`\n${checked} handlers and server pages checked, ${failures.length} problem(s)`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}
