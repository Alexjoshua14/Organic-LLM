-- After upgrading and rerunning the migration: nothing lost, guards filled in, and only
-- service_role can reach any of it.
DO $$
DECLARE
  f record;
  t text;
  r text;
  n int;
BEGIN
  ASSERT (SELECT github_user_id = 7 AND epoch = 0 AND unlinks = 0 FROM public.github_connection_guards
          WHERE owner_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'guard not filled from the connection';
  ASSERT (SELECT count(*) = 0 FROM public.github_connection_guards
          WHERE owner_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'a legacy token has no GitHub user';
  ASSERT (SELECT status = 'unlinked' AND account_id IS NULL FROM public.github_installation_links
          WHERE installation_id = 22), 'an existing link changed';
  ASSERT (SELECT kind = 'pat' FROM public.github_connections
          WHERE owner_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'a legacy token changed';

  SELECT count(*) INTO n FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'github\_%';
  ASSERT n = 13, format('expected 13 functions, found %s', n);
  FOR f IN SELECT oid, proname, prosecdef, proconfig FROM pg_proc
            WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'github\_%' LOOP
    ASSERT NOT f.prosecdef, f.proname || ' must run with the caller''s rights';
    ASSERT f.proconfig @> ARRAY['search_path=""'], f.proname || ' must pin search_path';
    ASSERT has_function_privilege('service_role', f.oid, 'EXECUTE'), f.proname || ' not callable';
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      ASSERT NOT has_function_privilege(r, f.oid, 'EXECUTE'), f.proname || ' callable by ' || r;
    END LOOP;
  END LOOP;

  FOREACH t IN ARRAY ARRAY['github_connections', 'github_installation_links',
                             'github_connection_guards', 'github_account_revocations'] LOOP
    ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass), t || ' has no RLS';
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      ASSERT NOT has_table_privilege(r, 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE'), t || ' open to ' || r;
    END LOOP;
  END LOOP;
END;
$$;
DELETE FROM public.github_connections;
DELETE FROM public.github_installation_links;
DELETE FROM public.github_connection_guards;
