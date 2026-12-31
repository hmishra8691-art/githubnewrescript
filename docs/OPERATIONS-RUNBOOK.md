# Operations runbook

Started 2026-12-30 with phase 1 of the platform audit's roadmap ("operational safety"). It says how to see a
failure, how to change a database, and what a person has to switch on because code cannot. Each section ends with
how to prove it works.

## 1. Error alerts

**What exists.** Every error a server route, page render or server action throws and does not catch is written as
one `[rescript:error]` line with an incident id (`instrumentation.ts` in each app, `@rescript/storage/observe`).
Four routes wrap themselves in `observed` and answer the user with that incident id. Messages are scrubbed of
addresses, tokens, keys and query strings; the route is reported as its pattern, never the address asked for.

**What you switch on.** In each of the three hosting projects (Studio, respondent app, Interviews) set

| Variable | Value |
| --- | --- |
| `ERROR_WEBHOOK_URL` | an incoming-webhook address of the channel that should be told (Slack-compatible: it receives `text` plus the report's fields) |

and redeploy. The same failure is sent at most once a minute per server instance.

**Prove it.** `GET /api/health` on each app: the `error-alerts` check is `ok` once the variable is set, and
"degraded" with the reason until then.

**What it does not cover.** A handler that catches its own error and answers 500 itself (about 150 places in the API
routes return a 500 of their own; they log, they do not alert). Errors in the browser. Slow requests. There is no
error-tracking service with grouping, history or release tracking — this is a log line and a message.

## 2. Uptime checks

**What exists.** `.github/workflows/synthetic.yml` runs `scripts/synthetic-check.mjs` every 15 minutes: each app's
`/api/health` must answer, and optionally one live survey link must render.

**What you switch on.** Repository → Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
| --- | --- |
| `STUDIO_URL`, `RUNTIME_URL`, `INTERVIEWS_URL` | each app's public address, no trailing slash |
| `SYNTHETIC_LIVE_LINK` | optional: the link of a small survey kept live for monitoring |
| `ALERT_WEBHOOK_URL` | where a failure is posted (may be the same channel as above) |

Until the addresses are set the workflow runs and checks nothing.

**Prove it.** Actions → synthetic-check → Run workflow. The log lists one line per app. To see an alert, set
`STUDIO_URL` to an address that does not answer, run it once, and set it back.

## 3. A failing check must block the merge

A pull request was merged in December 2026 while `programming audit / harnesses` was red. Nothing in the
repository can prevent that; it is a repository setting.

Repository → Settings → Branches → Add branch ruleset (or "Add rule") for `main`:

- Require a pull request before merging.
- Require status checks to pass, and add: `verify`, `migrations`, `programming audit / harnesses`.
- Require branches to be up to date before merging.
- Do not allow bypassing the above (include administrators).

Also under Settings → Code security: turn on secret scanning and push protection, and private vulnerability
reporting (SECURITY.md points reporters to it).

**Prove it.** Open a pull request that breaks a test. The merge button must be disabled.

## 4. Changing a database

**The rule.** A database changes only by a numbered file in `supabase/migrations`, and `schema_marks` has one row
for each file that ran. From 0134 the row can carry the file's checksum and what applied it.

**See what a database is missing** (reads only):

```
DATABASE_URL='postgres://…' pnpm db:status
```

The connection string is under the database host's connection settings; put it in your shell, not in a file that
is committed and not in a chat. `psql` must be installed (`brew install libpq` on macOS).

**Apply what is missing:**

```
DATABASE_URL='postgres://…' pnpm db:apply            # prints the plan and stops
DATABASE_URL='postgres://…' pnpm db:apply --yes      # applies, one file per transaction, stops at the first failure
```

Each applied file is recorded with its checksum. A file that fails is rolled back whole; the files before it stay.
Run it against staging first, then production. `MIGRATE_BY=name` records who ran it.

**Still allowed, not preferred:** pasting a file into the SQL editor. Every migration from 0134 on records itself
(the build refuses one that does not), so the row is still written — without a checksum, which `db:status` shows
as "by hand".

**What `db:status` says and what to do.**

| Line | Meaning | Do |
| --- | --- | --- |
| pending | no row for the file | `db:apply --yes`. Every file from 0002 on is written to be run twice, so a file that ran without leaving its row is safe to run again |
| CHANGED | the file was edited after it was applied | find out why; a migration that has run is never edited — write a new one |
| UNKNOWN | the database has a row this checkout has no file for | update the checkout before applying anything |

**First run against a database from before 0134.** It will list 0134 as pending, and any file whose mark is
missing. On 2026-12-30 production had 0124's table but no row for 0124, so expect `0124, 0134`.

**Prove it.** `pnpm db:status` ends with `pending   0` and no CHANGED or UNKNOWN line. The pipeline's `migrations`
job runs the same check on a clean database and runs `scripts/migrate.test.mjs` against throw-away databases.

**What it does not do.** It does not roll back a migration that succeeded (each file documents its own rollback),
does not take a lock against two people applying at once, and does not back anything up first.

## 5. Leftover copies of old data

`supabase/maintenance/leftovers_review_and_drop.sql` — two tables of old data that nothing reads and that the
erasure path does not reach. It is not a migration: dropping is permanent and is the owner's decision. Run its
first part, read it, then decide.

## 6. The capacity test on staging

`docs/LOAD-TEST-2026-12-30.md` is the one-machine test. This is the one that answers "how many respondents":
the real REST layer, the real pooler, the host's scaling. Nothing here touches production.

**Set up once.**

1. Staging database: the staging project, on the same migrations as production (`pnpm db:status` against it ends
   `pending   0`).
2. Staging respondent app: in the hosting dashboard create a second project from the same repository with root
   directory `apps/runtime`, in the region nearest the staging database. Give it the staging project's
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (from the staging project's API settings — never production's),
   and `RUNTIME_RATE_LIMIT=off` while the test runs, because the load comes from a few addresses.
3. A staging Studio pointed at the same database, or the SQL in `scripts/perf/fullstack/seed.mjs`, to publish a
   test survey with a quota and a live link. Export the survey's definition to a file.

**Run.** From a machine outside the host (one machine drives about 1,500 virtual respondents):

```
node scripts/perf/respondent-load.mjs --url https://<staging respondent app> --client <client> --study <study> \
  --def survey.json --mode live --vus 1000 --think 20000 --ramp 120 --duration 900
```

Steps of 100, 500, 1,000, 2,500, 5,000 and 10,000 virtual respondents, 15 minutes each, with a 20-second pause;
then 10,000 arriving at once (`--ramp 0`); then two hours at 10,000.

**Watch.** The script's save P50 / P95 / P99 and error rate. On the database: CPU, connections in use, slowest
statements. On the host: function duration and concurrency.

**Pass.** Save P95 under 500 ms, P99 under 2 s, errors under 0.1%, database CPU under 70% sustained. Afterwards,
against the staging database, each of these returns nothing:

```sql
-- a session with two rows
select session_id from public.responses where survey_id = '<survey>' group by 1 having count(*) > 1;
-- a quota cell whose count differs from the completes recorded against it
select * from (
  select c.quota_id, c.cell_id, c.is_test, c.count,
         (select count(*) from public.responses r
           where r.survey_id = c.survey_id and r.is_test = c.is_test and r.deleted_at is null
             and r.quota_cells @> jsonb_build_array(jsonb_build_object('quotaId', c.quota_id, 'cellId', c.cell_id))) as recorded
    from public.quota_counts c where c.survey_id = '<survey>') x
 where count <> recorded;
```

**If it fails at the current database size**, raise the staging database one size, repeat the failing step, and
record the size that passes. That size, with a margin, is what production needs before fieldwork of that volume.

**Afterwards.** Set `RUNTIME_RATE_LIMIT` back, and delete the test survey's responses.

## 7. Rehearsing a restore

Nobody has restored this database from a backup. Until someone has, the recovery time is unknown and the backup
is unproven.

1. In production's SQL editor, run the counts and keep the result with the time you ran it:

   ```sql
   select now() as taken_at,
          (select count(*) from public.responses)        as responses,
          (select count(*) from public.surveys)          as surveys,
          (select count(*) from public.survey_versions)  as versions,
          (select count(*) from public.profiles)         as profiles,
          (select count(*) from public.schema_marks)     as migrations,
          (select max(last_saved_at) from public.responses) as newest_response;
   ```

2. In the database host's dashboard, open the production project's backups. Note which kind exists: daily
   backups, or point-in-time recovery (an add-on). Note the time of the newest backup.
3. Restore that backup **into a new project**, never over production. Note the time you start and the time the
   new project is ready.
4. In the new project's SQL editor run the same counts. Compare: everything created before the backup's time must
   be there; the difference from step 1 is what a real incident at that moment would have lost.
5. Run `pnpm db:status` against the new project: it must end `pending   0`.
6. Record four numbers in this section: the backup's age when you started (the data you would lose), the time
   the restore took (how long you would be down), the row counts, and the date. Then delete the scratch project.

Storage buckets (uploads, recordings, exports) are not in a database backup. Whether they are backed up at all
is a separate question for the storage provider and is not answered here.

## 8. Security settings and checks (phase 3)

**In the code, on by default.**

| Control | What it does | Switch |
| --- | --- | --- |
| Request body ceiling | Each app refuses, before any handler, a request that declares more than 10 MB (200 MB on routes that receive files) | `<APP>_MAX_BODY_MB`, `<APP>_MAX_FILE_BODY_MB` |
| Work limits | Expensive requests are counted per signed-in account: model calls 120, imports 60, exports 60, analysis runs 300, each per five minutes; over the limit is 429 | `STUDIO_WORK_LIMITS=off` |

**For you to switch on: the Studio's full content security policy.** It is sent as report-only by default. With
it enforced, three Studio browser suites (134 checks) passed with no violation reported, and five suites in the
default mode reported none. Those suites do not cover everything a customer does (embedded media from other
sites, custom fonts, integrations). So: set `STUDIO_CSP=enforce` on staging first, use the Studio for a few days,
and read the host's logs for `[rescript:csp]`. If a legitimate source is blocked, add its origin to
`STUDIO_CSP_EXTRA`. Then set it in production. `STUDIO_CSP=report` puts it back.

**Erasure, proved against a real database.** `scripts/perf/fullstack/security-e2e.mjs` erases a respondent
through the real route and then searches every table for the response, the session, the invitation and the
address. It plants a row in each of the seven tables the erasure clears and exercises the request ceiling of all
three apps (set `INTERVIEWS_URL` for the third). Run it after any change to responses, invitations or the tables
beside them. It uploads no media: the storage side of an erasure is not covered.

**An independent penetration test** has not been done and cannot be done from inside. What to give a tester:
the three apps on staging, a workspace administrator and an ordinary member account, a live survey link, the
public API with a key, and this list of what to try first — another workspace's survey by id, a member acting as
an administrator, the respondent app's session and save routes with someone else's session id, share links past
their expiry, uploads, the import routes with hostile files, and the AI routes with instructions hidden in
survey text. Findings go through SECURITY.md's table.

## 9. Measuring the assistant with a real model (phase 4)

Everything about the assistant that can be measured without a model is measured on every change: the
instruction benchmarks, the planted-defect verifier, the narrative's number gate. What has never been measured is
the assistant with a real model behind it. The harness for that exists (`pnpm eval:ai`, 67 cases through the real
turn route); it needs a key, and only a person can supply one.

**Run it.**

1. Repository → Settings → Secrets and variables → Actions: add the secret `EVAL_AI_API_KEY` (a key of the model
   provider, created for evaluation only, with a spending limit). Optionally the variables `EVAL_AI_API_URL` and
   `EVAL_AI_MODEL`.
2. Actions → AI eval → Run workflow. Tick "record" to keep the replies as a cassette; leave the cost cap at 5.
3. Read the report in the run's artifacts: pass rate by category, cost, latency, and each failing case.
4. To make that run the reference, run locally with the same three variables in your shell and
   `pnpm eval:ai --update-baseline`, then commit `apps/studio/lib/eval/baseline.json` (and the cassette, so the
   run can be re-scored offline with `--replay`).

**After that, the baseline knows which prompt it measured.** Each run prints a prompt fingerprint — a hash of
the guides, the prompt builder and the capability brief. A real-model baseline stores it. When the prompt sources
change, every later run prints `PROMPT CHANGED` for that baseline, and `pnpm eval:ai --strict-prompt` fails. The
rule to hold to: a change to the assistant's instructions is not finished until the real-model evaluation has
been run again and the baseline updated.

**The narrative's number gate** is measured without a model (`pnpm bench --only narrative_gate`): true sentences
and the same sentences falsified by rule. A falsified sentence that passes is a gap in the gate; add the case to
`packages/analytics/src/claims.test.ts` and close it.

## 10. Shared import patterns (phase 6)

**What it is.** A workspace already remembers how it answered each kind of import question and offers that answer
first next time. With migration 0135, when at least three workspaces have each settled the same kind of question
the same way, a platform administrator can approve that choice as a shared pattern, and it is then offered first
to a workspace that has no history of its own for that question.

**What leaves a workspace.** Only when its administrator has switched sharing on, and only this: the kind of
question, the platform, and the choice — for example `clarification:randomize_scope:qualtrics` and
`randomize:fix_special`. The database refuses anything that is not short tokens, so a question's wording, an
answer or a file name cannot be stored. A vote is cast under a keyed hash of the workspace, so the platform's
tables say how many workspaces chose something and never which.

**There are no screens for this yet.** It is used through two addresses:

| Who | Address | What |
| --- | --- | --- |
| Workspace administrator | `GET /api/workspace/knowledge` | whether the workspace shares, and exactly what each vote would contain |
| Workspace administrator | `POST /api/workspace/knowledge` with `{ "share": true }` or `false` | on casts what is already settled; off withdraws every vote |
| Platform administrator | `GET /api/platform/patterns` | each pattern, workspaces per choice, and whether it may be approved |
| Platform administrator | `POST /api/platform/patterns` with `{ "key", "action": "approve" \| "reject" \| "retire", "choice" }` | the decision, recorded with who and when |

Sharing needs `INTEGRATIONS_SECRET_KEY` set for Studio: votes are hashed with a key derived from it. Changing
that key makes every workspace look new, so earlier votes are then counted beside new ones until they are
withdrawn.

**Before approving a pattern**, ask what it would do to a workspace that has never met the question: the approved
choice is put first, with a sentence saying it comes from other workspaces; the importer's own recommendation
stays as the first alternative; the person still chooses. An approval does not expire by itself when workspaces
later change their minds or leave — look at the tally again and retire it.

**Prove it.** `scripts/perf/fullstack/patterns-e2e.mjs` walks the gate through the real routes and then searches
the platform's tables for every workspace id and for a planted sentence.

## 11. Not in place yet

| Missing | Why it matters |
| --- | --- |
| A rehearsed restore from backup, with a measured time | nobody knows how long recovery takes, or whether it works |
| A staging database and app | nowhere to try a migration or a load test before production |
| An on-call owner and an incident procedure | an alert needs someone to receive it |
| Error tracking with history and grouping | the alert says something failed, not how often or since when |
| A full-system load test | capacity is an estimate |
