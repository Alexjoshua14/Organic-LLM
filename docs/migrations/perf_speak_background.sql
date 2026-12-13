-- Apply after perf_metrics.sql. Extends the existing consent-gated anonymous timing store.
BEGIN;

ALTER TABLE public.perf_events DROP CONSTRAINT IF EXISTS perf_events_journey_check;
ALTER TABLE public.perf_events ADD CONSTRAINT perf_events_journey_check
  CHECK (journey IN ('load', 'to-chat', 'to-arcadia', 'thread-switch', 'launcher-open', 'speak-background'));

-- A null bucket is a whole-window percentile computed from raw samples, never a
-- percentile of percentiles. The client requests 24 hourly or up to 30 daily buckets.
CREATE OR REPLACE FUNCTION public.perf_speak_background(
  p_since timestamptz,
  p_hourly boolean
)
RETURNS TABLE (phase text, bucket timestamptz, samples bigint, p50 numeric, p95 numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH timings AS (
    SELECT e.phase, e.ms,
      date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, e.hour, 'UTC') AS bucket
    FROM public.perf_events e
    WHERE e.journey = 'speak-background' AND e.kind = 'phase'
      AND e.hour >= greatest(p_since, now() - CASE WHEN p_hourly THEN interval '24 hours' ELSE interval '31 days' END)
      AND e.hour <= now()
  )
  SELECT t.phase, t.bucket, count(*),
    percentile_cont(0.50) WITHIN GROUP (ORDER BY t.ms)::numeric,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY t.ms)::numeric
  FROM timings t
  GROUP BY GROUPING SETS ((t.phase), (t.phase, t.bucket))
  ORDER BY 2 NULLS FIRST, 1
$$;

REVOKE EXECUTE ON FUNCTION public.perf_speak_background(timestamptz, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.perf_speak_background(timestamptz, boolean) TO service_role;

COMMIT;
