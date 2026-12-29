-- Run only in the disposable fixture database created by test-memory-feedback-db.sh.
-- Exercises actual grants, RLS, filtered aggregation and bucket boundaries.
BEGIN;
CREATE FUNCTION pg_temp.assert_true(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %', message; END IF; END;
$$;
CREATE FUNCTION pg_temp.expect_rejected(statement text, expected_state text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rejected boolean := false;
BEGIN
  BEGIN EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> expected_state THEN RAISE; END IF;
    rejected := true;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'Expected rejection: %', statement; END IF;
END;
$$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_rejected('SELECT * FROM public.perf_events', '42501');
SELECT pg_temp.expect_rejected('SELECT * FROM public.perf_summary(now())', '42501');
SELECT pg_temp.expect_rejected('SELECT * FROM public.perf_daily(now())', '42501');
SELECT pg_temp.expect_rejected($q$
  SELECT * FROM public.perf_insights(now(), now(), false, 'load', 'journey', 'chat:usable', '/chat/[id]', 'mobile', 250)
$q$, '42501');

SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_rejected('SELECT * FROM public.perf_events', '42501');
SELECT pg_temp.expect_rejected('SELECT * FROM public.perf_summary(now())', '42501');
SELECT pg_temp.expect_rejected('SELECT * FROM public.perf_daily(now())', '42501');
SELECT pg_temp.expect_rejected($q$
  SELECT * FROM public.perf_insights(now(), now(), false, 'load', 'journey', 'chat:usable', '/chat/[id]', 'mobile', 250)
$q$, '42501');

SET LOCAL ROLE service_role;
SET LOCAL TIME ZONE 'Pacific/Auckland';
-- Four relevant samples, two out of range and five from different cohorts.
INSERT INTO public.perf_events(hour,kind,journey,phase,route,trigger,device,conn,build,ms) VALUES
('2026-12-27T11:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','link','mobile','4g','1.2.3',999),
('2026-12-27T12:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','link','mobile','4g','1.2.3',100),
('2026-12-27T12:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','link','mobile','4g','1.2.3',250),
('2026-12-27T12:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','sidebar-thread','mobile','3g','1.2.4',400),
('2026-12-28T11:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','link','mobile','4g','1.2.3',500),
('2026-12-28T12:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','link','mobile','4g','1.2.3',900),
('2026-12-27T12:00Z','phase','thread-switch','chat:usable','/arcadia/[id]','link','mobile','4g','1.2.3',800),
('2026-12-27T12:00Z','journey','thread-switch','chat:usable','/arcadia/[id]','link','desktop','4g','1.2.3',800),
('2026-12-27T12:00Z','journey','thread-switch','chat:usable','/chat/[id]','link','mobile','4g','1.2.3',800),
('2026-12-27T12:00Z','journey','thread-switch','chat:ready','/arcadia/[id]','link','mobile','4g','1.2.3',800),
('2026-12-27T12:00Z','journey','load','chat:usable','/arcadia/[id]','document','mobile','4g','1.2.3',800);

CREATE TEMP TABLE hourly_insights AS SELECT * FROM public.perf_insights(
  '2026-12-27T11:00:01Z', '2026-12-28T11:00Z', true, 'thread-switch', 'journey',
  'chat:usable', '/arcadia/[id]', 'mobile', 250
);
SELECT pg_temp.assert_true((
  SELECT count(*) = 4 AND bool_and(n = 4 AND buckets = 2) FROM (
    SELECT dimension, sum(samples) AS n, count(*) AS buckets FROM hourly_insights GROUP BY dimension
  ) t
), 'each dimension has exactly four relevant samples across two buckets');
SELECT pg_temp.assert_true((
  SELECT samples = 3 AND p50 = 250 AND p95 = 385 AND within_budget = 2::numeric / 3
  FROM hourly_insights WHERE dimension = 'time' AND bucket = '2026-12-27T12'
), 'UTC hour, true percentiles and inclusive 250 ms share');
SELECT pg_temp.assert_true((
  SELECT array_agg(bucket ORDER BY bucket) = ARRAY['2026-12-27', '2026-12-28']
  FROM public.perf_insights('2026-12-27T11:00:01Z', '2026-12-28T11:00Z', false,
    'thread-switch', 'journey', 'chat:usable', '/arcadia/[id]', 'mobile', 250)
  WHERE dimension = 'time'
), 'UTC dates include partial days');
ROLLBACK;
