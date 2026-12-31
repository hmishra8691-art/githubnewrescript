-- 0135 against a migrated database: what the tables refuse, what the approval refuses, and who can reach them.
--   psql -v ON_ERROR_STOP=1 -q -f scripts/platform-patterns-sql-test.sql      (run by the pipeline's migrations job)
begin;
do $$
declare r record; msg text; n integer;
begin
  -- a key or a choice that could be a sentence cannot be stored, whatever the caller sends
  begin perform public.rescript_platform_pattern_vote('clarification:how old are you:qualtrics', 'clarification', 'keep', repeat('a', 32)); raise exception 'a sentence was stored as a key';
  exception when check_violation then null; end;
  begin perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'whatever the client wants here', repeat('a', 32)); raise exception 'a sentence was stored as a choice';
  exception when check_violation then null; end;
  begin perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'keep', '3f2b6c1e-1111-4222-8333-444455556666'); raise exception 'a workspace id was stored as a voter';
  exception when check_violation then null; end;

  -- two workspaces agree: not enough; the database refuses the approval
  perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'randomize:fix_special', repeat('a', 32));
  perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'randomize:fix_special', repeat('b', 32));
  begin perform public.rescript_platform_pattern_decide('clarification:randomize_scope:qualtrics', 'approve', 'randomize:fix_special', null); raise exception 'approved with two workspaces';
  exception when raise_exception then get stacked diagnostics msg = message_text; if msg not like 'not enough workspaces%' then raise; end if; end;

  -- a workspace voting twice is still one workspace
  perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'randomize:fix_special', repeat('a', 32));
  select workspaces into n from public.rescript_platform_pattern_tallies() where key = 'clarification:randomize_scope:qualtrics';
  if n <> 2 then raise exception 'a repeated vote was counted twice: %', n; end if;

  -- four workspaces, two against two: refused for disagreement
  perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'randomize:all', repeat('c', 32));
  perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'randomize:all', repeat('d', 32));
  begin perform public.rescript_platform_pattern_decide('clarification:randomize_scope:qualtrics', 'approve', 'randomize:fix_special', null); raise exception 'approved over a disagreement';
  exception when raise_exception then get stacked diagnostics msg = message_text; if msg not like 'workspaces disagree%' then raise; end if; end;

  -- two change their minds: three of four agree; approved, versioned, and the tally says how many, not who
  perform public.rescript_platform_pattern_vote('clarification:randomize_scope:qualtrics', 'clarification', 'randomize:fix_special', repeat('c', 32));
  if public.rescript_platform_pattern_decide('clarification:randomize_scope:qualtrics', 'approve', 'randomize:fix_special', null, 'reviewed') <> 'approved' then raise exception 'not approved'; end if;
  select * into r from public.rescript_platform_pattern_tallies() where key = 'clarification:randomize_scope:qualtrics';
  if r.status <> 'approved' or r.approved_choice <> 'randomize:fix_special' or r.version <> 1 or r.workspaces <> 4 or (r.choices ->> 'randomize:fix_special')::int <> 3 then raise exception 'tally wrong: %', row_to_json(r); end if;

  -- a workspace that switches sharing off takes its votes with it; retiring a pattern keeps its history
  if public.rescript_platform_pattern_unvote(repeat('a', 32)) <> 1 then raise exception 'unvote did not remove one vote'; end if;
  if public.rescript_platform_pattern_decide('clarification:randomize_scope:qualtrics', 'retire', null, null) <> 'retired' then raise exception 'not retired'; end if;
  select version into n from public.platform_patterns where key = 'clarification:randomize_scope:qualtrics';
  if n <> 1 then raise exception 'retiring changed the version'; end if;

  -- nobody but the service role: RLS on with no policy, no grant, no function executable by a browser role
  if exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('platform_patterns', 'platform_pattern_votes') and not c.relrowsecurity) then raise exception 'row-level security is off'; end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('platform_patterns', 'platform_pattern_votes')) then raise exception 'a policy exists'; end if;
  if has_table_privilege('authenticated', 'public.platform_patterns', 'select') or has_table_privilege('anon', 'public.platform_pattern_votes', 'select') then raise exception 'a browser role can read'; end if;
  if exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname like 'rescript_platform_pattern_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then raise exception 'a browser role can execute'; end if;
  -- sharing is off until a workspace turns it on
  if (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'share_import_patterns') <> 'false' then raise exception 'sharing is not off by default'; end if;
  raise notice 'platform patterns: 12 checks pass';
end $$;
rollback;
