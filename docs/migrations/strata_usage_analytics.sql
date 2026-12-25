-- Apply after admin_token_analytics.sql. This adds read-only reports over the
-- existing ledger. There are no changes to RLS, charging or historical rows.
BEGIN;

-- App-wide windows span owners. A small time index allows scans to skip older blocks.
CREATE INDEX IF NOT EXISTS idx_llm_usage_events_created_brin
  ON public.llm_usage_events USING brin (created_at);

-- Older Strata writes used the Stage surface. Keep the original surface constraint
-- and distinguish the operations here, including the former chat mapping.
CREATE OR REPLACE FUNCTION public.admin_usage_surface(p_surface text, p_operation text, p_route text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_operation LIKE 'strata%' OR p_operation LIKE 'llm/strata%'
       OR p_route ~ '^/api/(prototypes/)?strata(/|$)'
       OR (p_surface = 'stage' AND p_operation = 'chat' AND p_route = '/api/chat')
    THEN 'strata' ELSE coalesce(p_surface, 'unknown') END;
$$;

-- NULL owner is reserved for an explicit, admin-authorized application report.
-- Cost is gross USD from original events. The ledger tab shows adjustments separately.
CREATE OR REPLACE FUNCTION public.admin_usage_analytics(
  p_owner uuid, p_since timestamptz, p_until timestamptz
) RETURNS TABLE(
  day text, surface text, model text, operation text,
  input bigint, cached bigint, uncached bigint, unknown bigint, output bigint,
  reasoning bigint, calls bigint, cost_micros bigint
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  WITH usage AS (
    SELECT e.*,
      e.cache_reported IS TRUE AND e.cached_input_tokens <= e.input_tokens
        AND e.audio_input_tokens = 0 AS known
    FROM public.llm_usage_events e
    WHERE (p_owner IS NULL OR e.owner_id = p_owner)
      AND e.created_at >= p_since AND e.created_at < p_until
  )
  SELECT to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
    public.admin_usage_surface(e.surface, e.operation, e.route),
    e.model_id, coalesce(e.operation, 'unclassified'),
    sum(e.input_tokens::bigint + e.audio_input_tokens)::bigint,
    sum(CASE WHEN e.known THEN e.cached_input_tokens ELSE 0 END)::bigint,
    sum(CASE WHEN e.known THEN e.input_tokens - e.cached_input_tokens ELSE 0 END)::bigint,
    sum(CASE WHEN e.known THEN 0 ELSE e.input_tokens::bigint + e.audio_input_tokens END)::bigint,
    sum(e.output_tokens::bigint + e.audio_output_tokens)::bigint,
    sum(e.reasoning_tokens)::bigint, count(*), (sum(e.cost_usd) * 1000000)::bigint
  FROM usage e
  GROUP BY 1,2,3,4 ORDER BY 1,2,3,4;
$$;

-- Fetch profile IDs only when an admin opens the profile breakdown. The normal
-- report never includes identities. Cost ties have a stable pagination order.
CREATE OR REPLACE FUNCTION public.admin_usage_profiles(
  p_since timestamptz, p_until timestamptz, p_surface text, p_model text
) RETURNS TABLE(
  owner_id uuid, input bigint, output bigint, calls bigint, cost_micros bigint
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT e.owner_id, sum(e.input_tokens::bigint + e.audio_input_tokens)::bigint,
    sum(e.output_tokens::bigint + e.audio_output_tokens)::bigint, count(*),
    (sum(e.cost_usd) * 1000000)::bigint
  FROM public.llm_usage_events e
  WHERE e.created_at >= p_since AND e.created_at < p_until
    AND (p_surface IS NULL OR public.admin_usage_surface(e.surface, e.operation, e.route) = p_surface)
    AND (p_model IS NULL OR e.model_id = p_model)
  GROUP BY e.owner_id ORDER BY 5 DESC, 1;
$$;

REVOKE ALL ON FUNCTION public.admin_usage_surface(text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_usage_analytics(uuid,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_usage_profiles(timestamptz,timestamptz,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_usage_surface(text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_usage_analytics(uuid,timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_usage_profiles(timestamptz,timestamptz,text,text) TO service_role;
COMMIT;
