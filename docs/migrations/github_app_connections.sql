-- GitHub App connection (COA-506). Additive: run after github_connections.sql. Safe to run again,
-- including over an earlier version of this file.
-- Existing rows are legacy fine-grained tokens (kind 'pat'). They show "Reconnect" and are
-- purged on reconnect or 14 days after this migration (created_at defaults to now()).
-- After 14 days a token is never read again, and its row is deleted the next time that user's
-- connection loads. Rows of users who never come back stay sealed until this sweep is run:
--   DELETE FROM public.github_connections
--    WHERE kind = 'pat' AND created_at < now() - interval '14 days';
-- Tokens stay inside the sealed `enc:` ciphertext; every new column is non-secret.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';

ALTER TABLE public.github_connections
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'pat' CHECK (kind IN ('pat', 'app')),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS github_user_id bigint,
  ADD COLUMN IF NOT EXISTS login text CHECK (login IS NULL OR char_length(login) <= 39),
  ADD COLUMN IF NOT EXISTS connection_id uuid,
  ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_org_request_at timestamptz;

ALTER TABLE public.github_connections
  DROP CONSTRAINT IF EXISTS github_connections_app_identity;
ALTER TABLE public.github_connections
  ADD CONSTRAINT github_connections_app_identity CHECK (
    kind = 'pat' OR (github_user_id IS NOT NULL AND login IS NOT NULL AND connection_id IS NOT NULL)
  );

-- github_app_authorization.revoked webhooks address a connection by GitHub user id.
CREATE INDEX IF NOT EXISTS github_connections_github_user_id_idx
  ON public.github_connections (github_user_id) WHERE github_user_id IS NOT NULL;

-- One row per (Organic user, installation). An organization installation can be linked by
-- several users, so installation webhooks update every row with that installation_id.
CREATE TABLE IF NOT EXISTS public.github_installation_links (
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  account_login text NOT NULL CHECK (char_length(account_login) BETWEEN 1 AND 39),
  account_type text NOT NULL CHECK (account_type IN ('User', 'Organization')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'removed', 'unlinked')),
  repo_selection text CHECK (repo_selection IS NULL OR repo_selection IN ('all', 'selected')),
  repo_count integer CHECK (repo_count IS NULL OR repo_count >= 0),
  linked_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, installation_id)
);
-- The GitHub account's numeric id. "Disconnected" follows the account, so reinstalling the App
-- (which gets a new installation id) doesn't quietly relink it. Null until the next check.
ALTER TABLE public.github_installation_links
  ADD COLUMN IF NOT EXISTS account_id bigint CHECK (account_id IS NULL OR account_id > 0);
CREATE INDEX IF NOT EXISTS github_installation_links_installation_idx
  ON public.github_installation_links (installation_id);

ALTER TABLE public.github_installation_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_installation_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.github_installation_links TO service_role;

-- One row per Organic user, kept after a disconnect. Work that asks GitHub something first reads
-- this row, and may only save if nothing changed meanwhile.
--   revision: bumped by every change to the user's links or connection (not by a token refresh).
--   epoch: bumped by "Disconnect all". A sign-in started before it can no longer finish.
--   unlinks: bumped each time one account is disconnected. A Reconnect clicked before it lapses.
--   github_user_id: whose links are stored. It outlives a revoked grant, so signing in as someone
--     else afterwards still starts from a clean slate. Cleared by "Disconnect all".
CREATE TABLE IF NOT EXISTS public.github_connection_guards (
  owner_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0,
  epoch bigint NOT NULL DEFAULT 0,
  unlinks bigint NOT NULL DEFAULT 0,
  github_user_id bigint
);
-- For a database that ran an earlier version of this file.
ALTER TABLE public.github_connection_guards
  ADD COLUMN IF NOT EXISTS unlinks bigint NOT NULL DEFAULT 0;
ALTER TABLE public.github_connection_guards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_connection_guards FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.github_connection_guards TO service_role;
INSERT INTO public.github_connection_guards (owner_id, github_user_id)
  SELECT owner_id, github_user_id FROM public.github_connections WHERE kind = 'app'
  ON CONFLICT (owner_id) DO NOTHING;

-- Ending a grant on GitHub ends every sign-in of that GitHub account, including one another Organic
-- user is finishing right now. So the revoke is announced here in the same step that finds nobody
-- else connected, and a sign-in for that account may only be saved if no revoke is running and none
-- has started since its tokens were last seen working.
--   serial: bumped when a revoke starts.
--   running: revokes that haven't had GitHub's answer yet. Ignored after `until`, in case a server
--     stopped halfway.
CREATE TABLE IF NOT EXISTS public.github_account_revocations (
  github_user_id bigint PRIMARY KEY,
  serial bigint NOT NULL,
  running integer NOT NULL,
  until timestamptz NOT NULL
);
ALTER TABLE public.github_account_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_account_revocations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.github_account_revocations TO service_role;

-- Every function below runs with the caller's rights and only service_role may call it. Each
-- takes the owner's guard row first, so writes for one user happen one at a time on any server.
CREATE OR REPLACE FUNCTION public.github_lock_owner(p_owner uuid)
RETURNS public.github_connection_guards LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  g public.github_connection_guards;
BEGIN
  INSERT INTO public.github_connection_guards (owner_id) VALUES (p_owner)
    ON CONFLICT (owner_id) DO NOTHING;
  SELECT * INTO STRICT g FROM public.github_connection_guards WHERE owner_id = p_owner FOR UPDATE;
  RETURN g;
END;
$$;

-- Deciding "does another Organic user still use this GitHub account?" is serialized per account.
CREATE OR REPLACE FUNCTION public.github_lock_accounts(p_a bigint, p_b bigint)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  account bigint;
BEGIN
  FOR account IN
    SELECT DISTINCT x FROM unnest(ARRAY[p_a, p_b]) AS x WHERE x IS NOT NULL ORDER BY x
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('organic.github_account:' || account::text, 0));
  END LOOP;
END;
$$;

-- True when another Organic user is connected to this GitHub account, so its grant must stay.
-- Otherwise announces that the caller is about to end the grant; github_end_revocation follows.
CREATE OR REPLACE FUNCTION public.github_claim_revocation(p_github_user_id bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  PERFORM public.github_lock_accounts(p_github_user_id, NULL);
  PERFORM 1 FROM public.github_connections
   WHERE kind = 'app' AND github_user_id = p_github_user_id;
  IF FOUND THEN RETURN true; END IF;
  INSERT INTO public.github_account_revocations AS r (github_user_id, serial, running, until)
  VALUES (p_github_user_id, 1, 1, clock_timestamp() + interval '45 seconds')
  ON CONFLICT (github_user_id) DO UPDATE SET
    serial = r.serial + 1,
    running = CASE WHEN r.until > clock_timestamp() THEN r.running + 1 ELSE 1 END,
    until = excluded.until;
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.github_end_revocation(p_github_user_id bigint)
RETURNS void LANGUAGE sql VOLATILE SET search_path = '' AS $$
  UPDATE public.github_account_revocations SET running = greatest(running - 1, 0)
   WHERE github_user_id = p_github_user_id;
$$;

CREATE OR REPLACE FUNCTION public.github_revocation_state(p_github_user_id bigint)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'serial', coalesce(max(serial), 0),
    'running', coalesce(bool_or(running > 0 AND until > clock_timestamp()), false))
    FROM public.github_account_revocations WHERE github_user_id = p_github_user_id;
$$;

CREATE OR REPLACE FUNCTION public.github_replace_links(p_owner uuid, p_links jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  DELETE FROM public.github_installation_links AS l
   WHERE l.owner_id = p_owner
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_links) AS e
        WHERE (e->>'installation_id')::bigint = l.installation_id);
  INSERT INTO public.github_installation_links AS l (
    owner_id, installation_id, account_id, account_login, account_type, status,
    repo_selection, repo_count, linked_at, updated_at)
  SELECT p_owner, x.installation_id, x.account_id, x.account_login, x.account_type, x.status,
         x.repo_selection, x.repo_count, x.linked_at, now()
    FROM jsonb_to_recordset(p_links) AS x(
      installation_id bigint, account_id bigint, account_login text, account_type text,
      status text, repo_selection text, repo_count integer, linked_at timestamptz)
  ON CONFLICT (owner_id, installation_id) DO UPDATE SET
    account_id = excluded.account_id, account_login = excluded.account_login,
    account_type = excluded.account_type, status = excluded.status,
    repo_selection = excluded.repo_selection, repo_count = excluded.repo_count,
    linked_at = excluded.linked_at, updated_at = excluded.updated_at;
END;
$$;

-- Save a check's result, unless anything changed since the check read `p_revision`.
CREATE OR REPLACE FUNCTION public.github_commit_links(
  p_owner uuid, p_revision bigint, p_connection_id uuid, p_links jsonb, p_clear_pending boolean
) RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  g public.github_connection_guards;
BEGIN
  g := public.github_lock_owner(p_owner);
  IF g.revision <> p_revision THEN RETURN false; END IF;
  PERFORM 1 FROM public.github_connections
   WHERE owner_id = p_owner AND kind = 'app' AND connection_id = p_connection_id;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.github_replace_links(p_owner, p_links);
  IF p_clear_pending THEN
    UPDATE public.github_connections SET pending_org_request_at = NULL WHERE owner_id = p_owner;
  END IF;
  UPDATE public.github_connection_guards SET revision = revision + 1 WHERE owner_id = p_owner;
  RETURN true;
END;
$$;

-- Finish a sign-in: the connection and its links are saved together or not at all.
--   superseded: the user chose "Disconnect all" after starting it.
--   conflict: something else changed, or the grant is being ended; read again and retry.
-- `p_revocations` is the account's revocation serial from before its tokens were last seen working.
-- The sign-in it replaces is handed back to be revoked.
-- An earlier version of this file had one parameter fewer, which would stay as a second function.
DROP FUNCTION IF EXISTS public.github_commit_sign_in(
  uuid, bigint, bigint, uuid, bigint, text, text, jsonb, boolean);
CREATE OR REPLACE FUNCTION public.github_commit_sign_in(
  p_owner uuid, p_revision bigint, p_epoch bigint, p_revocations bigint, p_connection_id uuid,
  p_github_user_id bigint, p_login text, p_ciphertext text, p_links jsonb, p_clear_pending boolean
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  g public.github_connection_guards;
  prior public.github_connections;
  saved public.github_connections;
  revocation jsonb;
BEGIN
  g := public.github_lock_owner(p_owner);
  SELECT * INTO prior FROM public.github_connections WHERE owner_id = p_owner FOR UPDATE;
  PERFORM public.github_lock_accounts(p_github_user_id, prior.github_user_id);
  IF g.epoch <> p_epoch THEN
    RETURN jsonb_build_object('result', 'superseded',
      'shared', public.github_claim_revocation(p_github_user_id));
  END IF;
  revocation := public.github_revocation_state(p_github_user_id);
  IF g.revision <> p_revision OR (revocation->>'running')::boolean
     OR (revocation->>'serial')::bigint <> p_revocations THEN
    RETURN jsonb_build_object('result', 'conflict');
  END IF;

  INSERT INTO public.github_connections AS c (
    owner_id, ciphertext, kind, created_at, github_user_id, login, connection_id, generation,
    pending_org_request_at)
  VALUES (p_owner, p_ciphertext, 'app', now(), p_github_user_id, p_login, p_connection_id, 0, NULL)
  ON CONFLICT (owner_id) DO UPDATE SET
    ciphertext = excluded.ciphertext, kind = 'app', created_at = excluded.created_at,
    login = excluded.login, connection_id = excluded.connection_id, generation = 0,
    -- A request waiting on an organization belongs to the GitHub account that made it.
    pending_org_request_at = CASE
      WHEN c.github_user_id = excluded.github_user_id AND NOT p_clear_pending
      THEN c.pending_org_request_at END,
    github_user_id = excluded.github_user_id
  RETURNING * INTO saved;
  PERFORM public.github_replace_links(p_owner, p_links);
  UPDATE public.github_connection_guards
     SET revision = revision + 1, github_user_id = p_github_user_id WHERE owner_id = p_owner;

  RETURN jsonb_build_object(
    'result', 'ok',
    'row', to_jsonb(saved),
    'replaced', CASE WHEN prior.kind = 'app' THEN jsonb_build_object(
      'github_user_id', prior.github_user_id, 'ciphertext', prior.ciphertext,
      -- The same GitHub account counts as shared: the new sign-in uses it.
      'shared', public.github_claim_revocation(prior.github_user_id)) END);
END;
$$;

CREATE OR REPLACE FUNCTION public.github_unlink_installation(p_owner uuid, p_installation bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  PERFORM public.github_lock_owner(p_owner);
  UPDATE public.github_installation_links SET status = 'unlinked', updated_at = now()
   WHERE owner_id = p_owner AND installation_id = p_installation;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.github_connection_guards SET revision = revision + 1, unlinks = unlinks + 1
   WHERE owner_id = p_owner;
  RETURN true;
END;
$$;

-- "Disconnect all": everything goes in one step. Returns what was stored, so the sealed tokens can
-- be revoked, and whether another Organic user is still connected to the same GitHub account.
CREATE OR REPLACE FUNCTION public.github_disconnect_all(p_owner uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  prior public.github_connections;
  shared boolean := false;
BEGIN
  PERFORM public.github_lock_owner(p_owner);
  -- Waits for a token refresh being saved, so the newest tokens are the ones returned.
  SELECT * INTO prior FROM public.github_connections WHERE owner_id = p_owner FOR UPDATE;
  PERFORM public.github_lock_accounts(prior.github_user_id, NULL);
  DELETE FROM public.github_installation_links WHERE owner_id = p_owner;
  DELETE FROM public.github_connections WHERE owner_id = p_owner;
  UPDATE public.github_connection_guards
     SET revision = revision + 1, epoch = epoch + 1, github_user_id = NULL
   WHERE owner_id = p_owner;
  IF prior.owner_id IS NULL THEN RETURN NULL; END IF;
  IF prior.github_user_id IS NOT NULL THEN
    shared := public.github_claim_revocation(prior.github_user_id);
  END IF;
  RETURN jsonb_build_object('kind', prior.kind, 'github_user_id', prior.github_user_id,
    'ciphertext', prior.ciphertext, 'shared', shared);
END;
$$;

-- GitHub confirmed this exact sign-in is dead. A newer connection or refresh is left alone, and
-- the links stay so the user is asked to reconnect.
CREATE OR REPLACE FUNCTION public.github_drop_connection(
  p_owner uuid, p_connection_id uuid, p_generation integer
) RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  PERFORM public.github_lock_owner(p_owner);
  DELETE FROM public.github_connections
   WHERE owner_id = p_owner AND kind = 'app' AND connection_id = p_connection_id
     AND generation = p_generation;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.github_connection_guards SET revision = revision + 1 WHERE owner_id = p_owner;
  RETURN true;
END;
$$;

-- Webhook writes, for every user linked to the installation. Owners are locked in a fixed order.
CREATE OR REPLACE FUNCTION public.github_set_installation_status(
  p_installation bigint, p_status text, p_only text[]
) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  o uuid;
BEGIN
  FOR o IN SELECT owner_id FROM public.github_installation_links
            WHERE installation_id = p_installation ORDER BY owner_id
  LOOP
    PERFORM public.github_lock_owner(o);
    UPDATE public.github_installation_links SET status = p_status, updated_at = now()
     WHERE owner_id = o AND installation_id = p_installation AND status = ANY (p_only);
    IF FOUND THEN
      UPDATE public.github_connection_guards SET revision = revision + 1 WHERE owner_id = o;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.github_set_installation_repos(
  p_installation bigint, p_repo_selection text, p_repo_count integer
) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  o uuid;
BEGIN
  FOR o IN SELECT owner_id FROM public.github_installation_links
            WHERE installation_id = p_installation ORDER BY owner_id
  LOOP
    PERFORM public.github_lock_owner(o);
    UPDATE public.github_installation_links
       SET repo_selection = p_repo_selection, repo_count = p_repo_count, updated_at = now()
     WHERE owner_id = o AND installation_id = p_installation;
    UPDATE public.github_connection_guards SET revision = revision + 1 WHERE owner_id = o;
  END LOOP;
END;
$$;

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
              'github_lock_owner', 'github_lock_accounts', 'github_claim_revocation',
              'github_end_revocation', 'github_revocation_state', 'github_replace_links',
              'github_commit_links', 'github_commit_sign_in', 'github_unlink_installation',
              'github_disconnect_all', 'github_drop_connection', 'github_set_installation_status',
              'github_set_installation_repos')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END;
$$;

COMMIT;

-- The API layer caches the schema; make the new functions callable at once.
NOTIFY pgrst, 'reload schema';

-- Rollback. It deletes the only copies of users' sign-ins, so Organic can no longer end them on
-- GitHub: revoke all user tokens in the GitHub App's settings too. Expired legacy tokens go first,
-- because without `created_at` they would count as new if this migration were applied again.
-- BEGIN;
-- DELETE FROM public.github_connections
--  WHERE kind = 'app' OR created_at < now() - interval '14 days';
-- DROP FUNCTION IF EXISTS public.github_set_installation_repos, public.github_set_installation_status,
--   public.github_drop_connection, public.github_disconnect_all, public.github_unlink_installation,
--   public.github_commit_sign_in, public.github_commit_links, public.github_replace_links,
--   public.github_revocation_state, public.github_end_revocation, public.github_claim_revocation,
--   public.github_lock_accounts, public.github_lock_owner;
-- DROP TABLE IF EXISTS public.github_account_revocations;
-- DROP TABLE IF EXISTS public.github_connection_guards;
-- DROP TABLE IF EXISTS public.github_installation_links;
-- ALTER TABLE public.github_connections DROP CONSTRAINT IF EXISTS github_connections_app_identity,
--   DROP COLUMN IF EXISTS pending_org_request_at, DROP COLUMN IF EXISTS generation,
--   DROP COLUMN IF EXISTS connection_id, DROP COLUMN IF EXISTS login,
--   DROP COLUMN IF EXISTS github_user_id, DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS kind;
-- COMMIT;
-- NOTIFY pgrst, 'reload schema';
