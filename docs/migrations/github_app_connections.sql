-- GitHub App connection (COA-506). Additive: run after github_connections.sql.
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
CREATE INDEX IF NOT EXISTS github_installation_links_installation_idx
  ON public.github_installation_links (installation_id);

ALTER TABLE public.github_installation_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_installation_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.github_installation_links TO service_role;

COMMIT;

-- Rollback:
-- DROP TABLE IF EXISTS public.github_installation_links;
-- DELETE FROM public.github_connections WHERE kind = 'app';
-- ALTER TABLE public.github_connections DROP CONSTRAINT IF EXISTS github_connections_app_identity,
--   DROP COLUMN IF EXISTS pending_org_request_at, DROP COLUMN IF EXISTS generation,
--   DROP COLUMN IF EXISTS connection_id, DROP COLUMN IF EXISTS login,
--   DROP COLUMN IF EXISTS github_user_id, DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS kind;
