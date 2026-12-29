-- Only for the disposable database, after perf_metrics.sql and before perf_insights.sql.
-- This row represents data collected from a previous client and schema.
INSERT INTO public.perf_events(hour,kind,journey,phase,route,trigger,device,conn,build,ms)
VALUES ('2026-12-01T10:00Z','journey','load','chat:ready','/chat/[id]','document','desktop','4g','0.34.1',73);
