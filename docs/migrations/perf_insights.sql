-- Apply after perf_metrics.sql. Read-only breakdown for the admin performance
-- page. No new storage, identifiers, policies or changes to collection.
-- Both ends use the server's hour buckets. UTC dates include partial edge days.
BEGIN;

CREATE OR REPLACE FUNCTION public.perf_insights(
  p_since timestamptz, p_until timestamptz, p_hourly boolean,
  p_journey text, p_kind text, p_phase text, p_route text, p_device text,
  p_budget_ms integer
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
      e.build, e.conn, e.trigger, e.ms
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
    percentile_cont(0.50) WITHIN GROUP (ORDER BY r.ms)::numeric,
    percentile_cont(0.75) WITHIN GROUP (ORDER BY r.ms)::numeric,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY r.ms)::numeric,
    percentile_cont(0.99) WITHIN GROUP (ORDER BY r.ms)::numeric,
    count(*) FILTER (WHERE r.ms <= p_budget_ms)::numeric / count(*)
  FROM relevant AS r
  GROUP BY GROUPING SETS ((r.period), (r.build), (r.conn), (r.trigger))
  -- Prefer the timeline over an unbounded tail of rare versions.
  ORDER BY GROUPING(r.period), count(*) DESC, 2
  LIMIT 128
$$;

REVOKE EXECUTE ON FUNCTION public.perf_insights(timestamptz,timestamptz,boolean,text,text,text,text,text,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.perf_insights(timestamptz,timestamptz,boolean,text,text,text,text,text,integer)
  TO service_role;

COMMIT;
