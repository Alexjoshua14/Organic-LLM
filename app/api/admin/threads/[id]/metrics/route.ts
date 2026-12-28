import { readThreadForMetrics } from "@/data/supabase/thread-metrics";
import { requireAdmin } from "@/lib/admin/require-admin";
import { createThreadMetricsHandler } from "@/lib/api/admin-thread-metrics-handler";

export const GET = createThreadMetricsHandler({ requireAdmin, read: readThreadForMetrics });
