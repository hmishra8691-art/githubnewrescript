# The respondent app against a real Postgres, on one machine

`scripts/perf/respondent-load.mjs` measures the app with sessions held in memory. This folder adds the database:
a local Postgres with the whole migration chain, the respondent app pointed at it, and a load generator that
checks afterwards that no interview was lost, duplicated or miscounted.

**What stands in for what.** The apps talk to the database through Supabase's REST layer (PostgREST).
`rest-standin.mjs` is NOT PostgREST: it turns the calls supabase-js makes into SQL, as the service role, and answers
501 (and logs) for any grammar it does not know. So this measures the app's code and the real schema, functions,
constraints and triggers — not PostgREST, not Supabase's pooler, not the network, not Vercel.

**Run it** (needs Postgres 16 with `psql`, and the `pg` package — copy this folder somewhere outside the workspace,
`npm i pg` there, and set `RESCRIPT_REPO` to the checkout):

```
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGDATABASE=load RESCRIPT_REPO=/path/to/checkout
psql -d postgres -c "create database load"       # plus the auth shim the pipeline uses (verify.yml, migrations job)
node $RESCRIPT_REPO/scripts/migrate.mjs apply --yes
node seed.mjs                                     # a live 60-question survey with a hard quota (QUOTA_LIMIT, default 40)
psql -c "update public.project_wallets set balance = 1000000, total_added = 1000000, state = 'active'"
node rest-standin.mjs &                           # port 54321, 20 connections (SHIM_PORT, SHIM_POOL)
(cd $RESCRIPT_REPO/apps/runtime && SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=local RUNTIME_RATE_LIMIT=off npx next start -p 3001) &
node load.mjs --vus 250 --think 2000 --duration 60 --ramp 15
```

Never point any of this at a database that holds real data: `seed.mjs` deletes and recreates the `loadco`
workspace, and the wallet line above changes every wallet in the database.

Results of 30 December 2026: `docs/LOAD-TEST-2026-12-30.md`.

**Two more scripts use this stack, with the apps started with `MEDIA_STORAGE=memory MEDIA_ALLOW_MEMORY_STORAGE=1`**
(a store whose signed addresses no browser can reach, which is what a bucket with the wrong CORS policy looks like):

- `mobile-respondent-e2e.mjs` — a respondent on a 390 px touch screen through a real live link: choice, a ten-point
  scale (portrait, landscape, portrait), Likert grid, semantic differential, required text, an image upload, back
  and forward, the end page; then the stored answers are read back. Creates its own workspace on each run.
- `asset-upload-e2e.mjs` — an image into the Studio's library through the real routes and the Assets panel
  (Studio on :3000, `seed.json` from `seed.mjs`).
- `grid-respondent-e2e.mjs` — six grids with labels of their own (two made by the type picker's function out of
  other types) answered through a live link on a 1280 px screen and a 390 px touch screen; then the stored answers,
  the data dictionary, the SPSS variable types and the CSV are read. Runtime on :3001 (any storage).
