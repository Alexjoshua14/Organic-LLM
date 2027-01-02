-- Fictional evaluation artifacts only. Apply through the existing Supabase migration process.
-- No admin membership, credentials or client policies are created here.
BEGIN;

CREATE TABLE IF NOT EXISTS public.memory_eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE,
  mode text NOT NULL CHECK (mode IN ('offline', 'gateway')),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'partial', 'cancelled', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  artifact jsonb,
  CONSTRAINT memory_eval_state CHECK (
    (status = 'running') = (finished_at IS NULL)
    AND (status IN ('running', 'failed')) = (artifact IS NULL)
  ),
  CONSTRAINT memory_eval_fiction_only CHECK (
    artifact IS NULL OR (
      jsonb_typeof(artifact) = 'object'
      AND artifact @> jsonb_build_object(
        'schemaVersion', 1, 'id', id::text, 'mode', mode, 'status', status,
        'metadata', jsonb_build_object('dataset', 'fictional', 'simulated', mode = 'offline')
      )
      AND octet_length(artifact::text) <= 4194304
    )
  )
);

-- Only one evaluation per mode may be running. A later attempt can retire a timed-out lease.
CREATE UNIQUE INDEX IF NOT EXISTS memory_eval_active_mode ON public.memory_eval_runs(mode) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS memory_eval_runs_created ON public.memory_eval_runs(created_at DESC, id DESC);

ALTER TABLE public.memory_eval_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.memory_eval_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.memory_eval_runs TO service_role;
GRANT UPDATE(status, finished_at, artifact) ON TABLE public.memory_eval_runs TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
