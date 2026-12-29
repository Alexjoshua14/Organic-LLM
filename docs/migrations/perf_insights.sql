-- COA-1051. Review and apply after perf_metrics.sql. No backfill or event
-- identifiers. Existing millisecond writers continue to work. Re-runnable.
-- Run both transactions in order, without a wrapping transaction. The first
-- installs the constraint for new writes. The second checks the history while
-- inserts can continue. On a lock timeout, retry the script.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.perf_events
  ADD COLUMN IF NOT EXISTS cls numeric(9,6),
  ALTER COLUMN ms DROP NOT NULL;
ALTER TABLE public.perf_events DROP CONSTRAINT IF EXISTS perf_events_units_check;
ALTER TABLE public.perf_events ADD CONSTRAINT perf_events_units_check CHECK (
  (ms IS NOT NULL AND cls IS NULL AND phase <> 'vital:cls')
  OR
  (ms IS NULL AND cls IS NOT NULL AND cls BETWEEN 0 AND 100 AND phase = 'vital:cls'
    AND kind = 'phase' AND journey = 'load' AND trigger = 'document')
) NOT VALID;

-- The existing function keeps its signature and all timing units. perf_daily
-- already restricts itself to whole journeys, which can never be CLS.
CREATE OR REPLACE FUNCTION public.perf_summary(
  p_since timestamptz,
  p_budget_ms integer DEFAULT 250
)
RETURNS TABLE (
  journey text, phase text, kind text, route text, device text,
  samples bigint, p50 numeric, p75 numeric, p95 numeric, p99 numeric, within_budget numeric
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT
    e.journey, e.phase, e.kind, e.route, e.device,
    count(*)::bigint,
    percentile_cont(0.50) WITHIN GROUP (ORDER BY e.ms)::numeric,
    percentile_cont(0.75) WITHIN GROUP (ORDER BY e.ms)::numeric,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY e.ms)::numeric,
    percentile_cont(0.99) WITHIN GROUP (ORDER BY e.ms)::numeric,
    (count(*) FILTER (WHERE e.ms <= p_budget_ms))::numeric / count(*)
  FROM public.perf_events e
  WHERE e.hour >= p_since AND e.ms IS NOT NULL
  GROUP BY e.journey, e.phase, e.kind, e.route, e.device
$$;

-- A separate summary keeps the unitless p75 guide outside the 250 ms budget.
CREATE OR REPLACE FUNCTION public.perf_cls_summary(
  p_since timestamptz,
  p_threshold numeric
)
RETURNS TABLE (
  journey text, phase text, kind text, route text, device text,
  samples bigint, p50 numeric, p75 numeric, p95 numeric, p99 numeric, within_budget numeric
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT
    e.journey, e.phase, e.kind, e.route, e.device,
    count(*)::bigint,
    percentile_cont(0.50) WITHIN GROUP (ORDER BY e.cls)::numeric,
    percentile_cont(0.75) WITHIN GROUP (ORDER BY e.cls)::numeric,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY e.cls)::numeric,
    percentile_cont(0.99) WITHIN GROUP (ORDER BY e.cls)::numeric,
    (count(*) FILTER (WHERE e.cls <= p_threshold))::numeric / count(*)
  FROM public.perf_events e
  WHERE e.hour >= p_since AND e.cls IS NOT NULL
  GROUP BY e.journey, e.phase, e.kind, e.route, e.device
$$;

-- Match a single, validated measurement series. UTC days can be partial.
CREATE OR REPLACE FUNCTION public.perf_insights(
  p_since timestamptz, p_until timestamptz, p_hourly boolean,
  p_journey text, p_kind text, p_phase text, p_route text, p_device text,
  p_target numeric
)
RETURNS TABLE (
  dimension text, bucket text, samples bigint, p50 numeric, p75 numeric,
  p95 numeric, p99 numeric, within_budget numeric
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  WITH relevant AS (
    SELECT
      CASE WHEN p_hourly THEN to_char(e.hour AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24')
        ELSE to_char(e.hour AT TIME ZONE 'UTC', 'YYYY-MM-DD') END AS period,
      e.build, e.conn, e.trigger, coalesce(e.cls, e.ms::numeric) AS measurement
    FROM public.perf_events AS e
    WHERE e.hour >= p_since AND e.hour <= p_until
      AND e.journey = p_journey AND e.kind = p_kind AND e.phase = p_phase
      AND e.route = p_route AND e.device = p_device
  )
  SELECT
    CASE WHEN GROUPING(r.period) = 0 THEN 'time'
      WHEN GROUPING(r.build) = 0 THEN 'build'
      WHEN GROUPING(r.conn) = 0 THEN 'conn'
      ELSE 'trigger' END,
    coalesce(r.period, r.build, r.conn, r.trigger),
    count(*)::bigint,
    percentile_cont(0.50) WITHIN GROUP (ORDER BY r.measurement)::numeric,
    percentile_cont(0.75) WITHIN GROUP (ORDER BY r.measurement)::numeric,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY r.measurement)::numeric,
    percentile_cont(0.99) WITHIN GROUP (ORDER BY r.measurement)::numeric,
    count(*) FILTER (WHERE r.measurement <= p_target)::numeric / count(*)
  FROM relevant AS r
  GROUP BY GROUPING SETS ((r.period), (r.build), (r.conn), (r.trigger))
  -- Prefer the timeline over an unbounded tail of rare versions.
  ORDER BY GROUPING(r.period), count(*) DESC, 2
  LIMIT 128
$$;

REVOKE EXECUTE ON FUNCTION public.perf_summary(timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.perf_cls_summary(timestamptz, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.perf_summary(timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.perf_cls_summary(timestamptz, numeric) TO service_role;
REVOKE EXECUTE ON FUNCTION public.perf_insights(timestamptz,timestamptz,boolean,text,text,text,text,text,numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.perf_insights(timestamptz,timestamptz,boolean,text,text,text,text,text,numeric)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.perf_events VALIDATE CONSTRAINT perf_events_units_check;
COMMIT;
