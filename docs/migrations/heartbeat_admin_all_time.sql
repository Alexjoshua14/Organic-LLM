-- Apply after heartbeat_admin_telemetry.sql on databases that already have the
-- reporting RPC. Extends allowed windows with All time (240 hours = full raw retention).
-- Summary still covers the whole filtered window; the runs list stays paginated.
BEGIN;
CREATE OR REPLACE FUNCTION public.read_admin_heartbeat_telemetry(
  p_hours INTEGER DEFAULT 24,
  p_status TEXT DEFAULT 'all',
  p_offset INTEGER DEFAULT 0,
  p_until TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
) RETURNS JSONB
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, public
SET statement_timeout = '8s'
AS $$
DECLARE result JSONB;
BEGIN
  IF p_hours IS NULL OR p_hours NOT IN (1, 24, 168, 240)
    OR p_offset IS NULL OR p_offset < 0 OR p_offset > 10000
    OR p_until IS NULL OR p_until > CURRENT_TIMESTAMP + INTERVAL '1 minute'
    OR p_until < CURRENT_TIMESTAMP - INTERVAL '1 day'
    OR p_status IS NULL OR p_status NOT IN (
      'all', 'no-subagents', 'unavailable', 'too-soon', 'unchanged', 'claimed-elsewhere',
      'quiet', 'notable', 'error', 'blocked-budget', 'invalid-target'
    ) THEN
    RAISE EXCEPTION 'Invalid telemetry query';
  END IF;

  WITH selected AS MATERIALIZED (
    SELECT id, started_at, status, stage, subagent_count, working_subagent_count,
      duration_ms, evaluation_attempted, evaluation_duration_ms,
      snapshot_chars, snapshot_duration_ms, input_tokens, output_tokens,
      cost_usd, event_count, model_id, provider, error_code
    FROM public.heartbeat_runs
    WHERE started_at >= p_until - make_interval(hours => p_hours)
      AND started_at < p_until
      AND (p_status = 'all' OR status = p_status)
  ), summary AS (
    SELECT jsonb_build_object(
      'runs', count(*),
      'evaluations', count(*) FILTER (WHERE evaluation_attempted),
      'notable', count(*) FILTER (WHERE status = 'notable'),
      'errors', count(*) FILTER (WHERE status = 'error'),
      'input_tokens', sum(input_tokens), 'output_tokens', sum(output_tokens),
      'token_samples', count(input_tokens),
      'input_avg', avg(input_tokens),
      'input_p50', percentile_cont(0.5) WITHIN GROUP (ORDER BY input_tokens),
      'input_p95', percentile_cont(0.95) WITHIN GROUP (ORDER BY input_tokens),
      'input_max', max(input_tokens),
      'duration_p50', percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms),
      'duration_p95', percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms),
      'evaluation_p50', percentile_cont(0.5) WITHIN GROUP (ORDER BY evaluation_duration_ms),
      'evaluation_p95', percentile_cont(0.95) WITHIN GROUP (ORDER BY evaluation_duration_ms),
      'working_avg', avg(working_subagent_count), 'working_max', max(working_subagent_count),
      'working_samples', count(working_subagent_count),
      'snapshot_chars_avg', avg(snapshot_chars),
      'snapshot_duration_avg', avg(snapshot_duration_ms),
      'reported_cost', sum(cost_usd), 'cost_samples', count(cost_usd),
      'jev_estimated_cost', sum(input_tokens) FILTER (WHERE model_id = 'typesafe-ai/jev') * 0.04 / 1000000,
      'jev_estimate_samples', count(input_tokens) FILTER (WHERE model_id = 'typesafe-ai/jev')
    ) AS value FROM selected
  ), statuses AS (
    SELECT status, count(*) AS runs FROM selected GROUP BY status
  ), page AS (
    SELECT id, started_at, status, stage, subagent_count, working_subagent_count,
      duration_ms, evaluation_duration_ms, snapshot_chars, snapshot_duration_ms,
      input_tokens, output_tokens, cost_usd, event_count, model_id, provider, error_code
    FROM selected ORDER BY started_at DESC, id DESC LIMIT 50 OFFSET p_offset
  )
  SELECT jsonb_build_object(
    'summary', (SELECT value FROM summary),
    'statuses', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.runs DESC, s.status) FROM statuses s), '[]'::jsonb),
    'runs', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.started_at DESC, p.id DESC) FROM page p), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.read_admin_heartbeat_telemetry(INTEGER, TEXT, INTEGER, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_admin_heartbeat_telemetry(INTEGER, TEXT, INTEGER, TIMESTAMPTZ)
  TO service_role;
COMMIT;
