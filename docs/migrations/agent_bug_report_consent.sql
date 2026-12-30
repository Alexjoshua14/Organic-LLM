-- Account-level opt-in for structured Organic bug reports. Absence means off.
-- Apply as postgres. Access and eligibility are checked by the server for every send.
BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_bug_report_consent (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.agent_bug_report_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_bug_report_consent FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.agent_bug_report_consent TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
