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
