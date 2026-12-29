import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { mockModulePreservingReal } from "../helpers/module-mock";

import * as auth from "@/lib/admin/require-admin";
import * as supabase from "@/lib/supabase/supabase-admin";
import { HEAD } from "@/app/api/admin/performance/route";
import PerformancePage from "@/app/admin/performance/page";

const admin = { sbUserId: "admin", clerkUserId: "verified" };
const gate = mock(async (): Promise<auth.AdminContext | null> => null);
const rpc = mock(async (name: string, _params: Record<string, unknown>) => ({
  data:
    name === "perf_summary"
      ? [
          {
            kind: "journey",
            journey: "thread-switch",
            phase: "chat:usable",
            device: "desktop",
            route: "/arcadia/[id]",
            samples: 180,
            p50: 85,
            p75: 127,
            p95: 181,
            p99: 389,
            within_budget: 0.97,
            private: "private data",
          },
        ]
      : [],
  error: null,
}));
let restore: (() => void)[] = [];
beforeEach(() => {
  gate.mockReset().mockResolvedValue(null);
  rpc.mockClear();
  restore = [
    mockModulePreservingReal("@/lib/admin/require-admin", auth, { requireAdmin: gate }),
    mockModulePreservingReal("@/lib/supabase/supabase-admin", supabase, {
      supabaseAdmin: { rpc } as unknown as typeof supabase.supabaseAdmin,
    }),
  ];
});
afterEach(() => {
  for (const reset of restore) reset();
});

describe("Performance is admin-only", () => {
  test("a direct page request cannot read aggregates by bypassing the layout", async () => {
    const page = await PerformancePage({ searchParams: Promise.resolve({ range: "30d" }) });
    expect(page).toBeNull();
    expect(gate).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
  });

  test("the overlay probe returns only a fresh access decision and no data", async () => {
    for (const allowed of [false, true, false]) {
      gate.mockResolvedValue(allowed ? admin : null);
      const response = await HEAD();
      expect(response.status).toBe(allowed ? 204 : 403);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await response.text()).toBe("");
    }
    expect(gate).toHaveBeenCalledTimes(3);
    expect(rpc).not.toHaveBeenCalled();
  });

  test("each filter change authorizes again and only sanitized aggregates leave the page", async () => {
    gate.mockResolvedValue(admin);
    const page = await PerformancePage({ searchParams: Promise.resolve({ range: "24h" }) });
    expect(page).not.toBeNull();
    expect(JSON.stringify(page?.props)).not.toContain("private data");
    expect(JSON.stringify(page?.props)).not.toContain("verified");
    expect(rpc.mock.calls.map(([fn]) => fn)).toEqual([
      "perf_summary",
      "perf_daily",
      "perf_cls_summary",
      "perf_insights",
    ]);
    rpc.mockClear();
    gate.mockResolvedValue(null);
    expect(await PerformancePage({ searchParams: Promise.resolve({ range: "30d" }) })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  test("URL data cannot select raw paths or become query arguments", async () => {
    gate.mockResolvedValue(admin);
    const page = await PerformancePage({
      searchParams: Promise.resolve({ range: "30d", route: "/chat/secret" }),
    });
    expect(JSON.stringify(page?.props)).not.toContain("secret");
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("secret");
    expect(rpc.mock.calls.map(([fn]) => fn)).toEqual([
      "perf_summary",
      "perf_daily",
      "perf_cls_summary",
    ]);
  });
});
