# Staging findings

A staging database (`rescript-staging`, Supabase project `oxbvqkiyadipknccsopn`) was created on 3 December 2026 and
every migration was applied to it from the repository with the Supabase CLI. This file records what that turned up.
Production (`gouxrdjpiejuliucqwoy`) was only read.

## The build

- All 122 migrations applied in order on a clean database, after the workaround in finding 1.
- Staging and production agree on policies (172), functions (183) and row-level security (on every table).
- Production has six more tables, all response partitions: three earlier months (September to November 2026), and
  three far-future months (2056, 2087, 2092) holding one response each. Those three are legacy responses whose random
  ids happen to fall in the time-ordered id range; migration 0111 describes this and creates their partitions on
  purpose. Not a defect. (I first reported it as one; reading 0111 and the rows' id version corrected that.)

## Finding 1: migrations depended on the connection's search path

`0001` and `0069` call `gen_random_bytes` (pgcrypto) by bare name in column defaults. On Supabase pgcrypto is in the
schema `extensions`. The SQL editor's role has that schema on its search path; the role the CLI pushes with
(`cli_login_postgres`) does not, so `supabase db push` failed on the first migration.

- Workaround used: push with `--db-url` as the `postgres` role.
- Fix: both files now set `search_path = public, extensions` before they need it. A fresh CLI push no longer needs
  the workaround. Not yet re-proven by a second clean push.

## Finding 2: the Trust ID resolver could never create an identity (production)

`rescript_rtid_resolve` is `security definer set search_path = public` and mints a new Trust ID with
`gen_random_bytes(12)`. With that search path the call fails (`42883: function gen_random_bytes(integer) does not
exist`) and rolls back. The runtime admits the respondent when the identity check fails, so nothing surfaced.

- Effect: on any project with cross-survey deduplication switched on (shadow or enforce), no Trust ID, no ledger row
  and no duplicate check was made for a respondent the resolver had not seen before, which is every respondent, since
  none could be created. Production has 0 rows in `respondent_trust_ids`.
- Reproduced on staging by calling the function. With the fix applied in a rolled-back transaction the call gets past
  the mint and stops only on the made-up customer id.
- Fix: migration `0123_rtid_resolve_search_path.sql` adds `extensions` to the function's search path, and refuses to
  apply if any other function has the same fault (it finds exactly this one before the fix and none after, checked on
  staging in a rolled-back transaction).
- Not done: the migration is not applied anywhere yet. After it is, the admission path should be run end to end on
  staging with deduplication on, because nothing downstream of the mint (`rescript_rtid_reserve`, the ledger, the
  decision) has ever run against a real database either.
- Why the tests missed it: the identity tests run against an in-memory stand-in for the database, which has no
  search path.
