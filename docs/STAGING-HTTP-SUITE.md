# The staging HTTP suite

`scripts/staging-http.mjs` calls a running Studio over HTTP, with real sessions, against the
staging database. It is the test of the things a memory database and a faked backend cannot show:
the guard as deployed, the SQL functions, row level security, and the audit trail.

Status on 2026-12-03: written, and its fixtures checked against the packages (below). **It has not
been run against staging yet.** The first run is the test of the suite as much as of the product;
expect some checks to fail because the suite assumed a response shape wrongly, and read each
failure before believing it.

## What it needs

A Studio on `http://localhost:3000` whose `apps/studio/.env.local` has these names set. Values come
from the staging project's dashboard (Project Settings → API) or are made up locally; none of them
is a production value.

| Name | What it is |
| --- | --- |
| `SUPABASE_URL` | the staging project's URL (`https://oxbvqkiyadipknccsopn.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | staging's service role key |
| `SUPABASE_ANON_KEY` | staging's anon key |
| `STUDIO_PUBLIC_URL` | `http://localhost:3000` |
| `NEXT_PUBLIC_RUNTIME_URL` | `http://localhost:3001` |
| `AUTH_HASH_SALT` | any long random string (staging only) |
| `QUALITY_HASH_SALT` | any long random string (staging only) |
| `INTEGRATIONS_SECRET_KEY` | any long random string (staging only) |
| `CRON_SECRET` | any long random string (staging only) |
| `AI_API_URL` | `fake:` so nothing calls a model |

Leave `RESEND_API_KEY` unset: sharing a project then sends no mail. The accounts the suite makes
use addresses under `staging.rescript.test`, which cannot receive mail in any case.

The suite reads one line of that file, `SUPABASE_URL`, and refuses to start unless it names the
staging project. It also refuses any Studio that is not on localhost.

## Running it

```
pnpm -r --filter "./packages/*" build
(cd apps/studio && npx next dev -p 3000)        # one terminal
node scripts/staging-http.mjs                   # another
```

`STG_ONLY=tenant,roles` runs only those sections (the seed always runs). `STG_JSON=1` also writes
`scripts/.staging-http.result.json`. Exit code 0 means every check passed.

## What it seeds, and how

Only through the product's own routes:

- six accounts by `POST /api/auth/signup`: owner, editor, reviewer, viewer, tester, outsider. Each
  gets its own workspace, as any signup does. Passwords are generated on the first run and kept in
  `scripts/.staging-http.state.json` (git-ignored, mode 600); later runs sign in with them.
- one survey per run in the owner's workspace (six questions), shared with the editor, reviewer,
  viewer and tester (as `test_user`); and one survey in the outsider's workspace.
- 60 TEST responses through the data-migration route (`POST …/import-data`, preview then commit),
  generated from a fixed seed. They are test data in the TEST dataset of a test database.

Every run adds a survey pair and 60 responses. Nothing is deleted; staging can be reset by
dropping and re-pushing the project.

## What it checks

1. **No session** — 401 on four routes.
2. **Tenant isolation** — twelve routes of the owner's survey answer the outsider 404 "Unknown
   project" with no project detail; the reverse; neither project list shows the other's survey; a
   collaborator from another workspace does see the shared one.
3. **The role table** — ten routes × five roles, let through or 403, against a table written out in
   the script; plus the edit lock for the three roles that may not take it.
4. **No escalation** — an editor cannot grant project admin, cannot grant owner, cannot change an
   existing collaborator's access; the viewer is still a viewer afterwards.
5. **Revision conflicts** — a draft save and a plan edit based on an old revision are refused (409)
   and the newer work is what is stored; a second editor is told the lock is held; an editor
   without the lock cannot edit the plan.
6. **The data routes** — text frames (saved and preview), the analysis agent, the reproducible
   export, on the 60 stored responses; the viewer is refused the export.
7. **Idempotence** — the same migration batch is refused a second time; still 60 responses.
8. **The audit trail** — the project's activity has `project.created`, `project.shared`,
   `responses.imported`, `survey.modified`, `responses.exported`, and nothing of the outsider's.

## Checked without a database

The fixtures were run through the built packages on 2026-12-03: the definition parses; the CSV maps
6 of 6 columns, 60 rows, no value lost; the text frame parses, applies as `set_text_frame`, and
codes 60 of 60 answers; the analysis agent takes 3 steps on SAT; the reproducible export has 60
rows, a script and 12 checks. Route paths, bodies and status codes were read from the route files.

## Not covered

- Respondents answering through the runtime. The 60 responses arrive by migration, so admission,
  quotas, quality scoring and the Trust ID resolver (finding 2 in
  `STAGING-FINDINGS-2026-12-03.md`) are not exercised.
- P7 two-session co-editing, the client portal, report sharing and collaboration, P5.
- Custom roles, expiring access, a locked project, workspace baseline roles, platform admin.
- Rate limits and sign-in throttling.
- Anything a model does (`AI_API_URL=fake:`).
