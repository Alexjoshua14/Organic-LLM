-- Jev Stage prototype only. Apply before enabling versioned writers. Drain old
-- turns and resolve or expire legacy 15-minute cards before switching all workers.
BEGIN;

CREATE TABLE public.jev_stage_heads (
  owner_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  version bigint NOT NULL CHECK (version > 0),
  ciphertext text NOT NULL CHECK (ciphertext LIKE 'enc:v1:%')
);

-- The server derives owner_id from lab access. No client may author a tool proposal.
ALTER TABLE public.jev_stage_heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jev_stage_heads FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE (version, ciphertext) ON public.jev_stage_heads TO service_role;

COMMIT;
