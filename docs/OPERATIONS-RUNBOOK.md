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

## 6. Not in place yet

| Missing | Why it matters |
| --- | --- |
| A rehearsed restore from backup, with a measured time | nobody knows how long recovery takes, or whether it works |
| A staging database and app | nowhere to try a migration or a load test before production |
| An on-call owner and an incident procedure | an alert needs someone to receive it |
| Error tracking with history and grouping | the alert says something failed, not how often or since when |
| A full-system load test | capacity is an estimate |
