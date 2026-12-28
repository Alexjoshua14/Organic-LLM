-- Tool activity of each subagent's current assignment (COA-1008).
-- Additive. Run after threads_subagent_threads.sql, before or after deploying: until it runs,
-- the app reads boards without this column and records nothing.
--
-- Not listed in threads_00_lock_hierarchy's columns, so activity writes never take that lock.
-- To roll back, revert the app and drop the column.

ALTER TABLE public.threads ADD COLUMN IF NOT EXISTS subagent_activity text;

COMMENT ON COLUMN public.threads.subagent_activity IS
  'Display summary of the current assignment''s tool calls: "<goal id>:<encrypted JSON>". The plain goal id lets a write from an older run be refused. Never holds raw tool input, output or errors.';
