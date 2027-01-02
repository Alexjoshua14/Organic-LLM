-- One sealed account record. The client reads only a projection from the authenticated route.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.github_connections (
  owner_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  ciphertext text NOT NULL CHECK (
    ciphertext LIKE 'enc:%' AND octet_length(ciphertext) BETWEEN 32 AND 16384
  )
);
ALTER TABLE public.github_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_connections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.github_connections TO service_role;

COMMIT;
