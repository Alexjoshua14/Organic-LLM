import { afterEach, expect, mock, spyOn, test } from "bun:test";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { readTokenAnalytics, readUsageProfiles } from "@/data/supabase/token-analytics";

let restore: { mockRestore(): void } | undefined;
afterEach(() => restore?.mockRestore());
const bucket = {
  day: "2026-11-13",
  surface: "chat",
  model: "test",
  operation: "chat",
  input: 10,
  cached: 5,
  uncached: 5,
  unknown: 0,
  output: 1,
  calls: 1,
  reasoning: 1,
  cost_micros: "456",
};
test("pages grouped analytics past PostgREST's default limit", async () => {
  const range = mock(async (from: number, _to: number) => ({
    data: from === 0 ? Array(1000).fill(bucket) : [bucket],
    error: null,
  }));
  restore = spyOn(supabaseAdmin, "rpc").mockImplementation(() => ({ range }) as never);
  expect((await readTokenAnalytics("owner", "start", "end")).length).toBe(1001);
  expect(range).toHaveBeenNthCalledWith(2, 1000, 1999);
});
test("a later page failure discards partial aggregates", async () => {
  const range = mock(async (from: number, _to: number) =>
    from === 0
      ? { data: Array(1000).fill(bucket), error: null }
      : { data: null, error: { message: "unavailable" } }
  );
  restore = spyOn(supabaseAdmin, "rpc").mockImplementation(() => ({ range }) as never);
  await expect(readTokenAnalytics("owner", "start", "end")).rejects.toThrow(
    "Token aggregation failed"
  );
});
test("rejects corrupt aggregates instead of rendering NaN", async () => {
  restore = spyOn(supabaseAdmin, "rpc").mockImplementation(
    () => ({ range: async () => ({ data: [{ ...bucket, input: "bad" }], error: null }) }) as never
  );
  await expect(readTokenAnalytics("owner", "start", "end")).rejects.toThrow(
    "Invalid token aggregate"
  );
});

test("costs and counts accept exact integer strings but reject partial and unsafe results", async () => {
  let data = [{ ...bucket, cost_micros: "123456", private_column: "irrelevant" }] as Record<
    string,
    unknown
  >[];
  restore = spyOn(supabaseAdmin, "rpc").mockImplementation(
    () => ({ range: async () => ({ data, error: null }) }) as never
  );
  const [result] = await readTokenAnalytics(null, "start", "end");
  expect(result.costMicros).toBe(123456);
  expect(result).not.toHaveProperty("private_column");
  for (const invalid of [
    null,
    false,
    1.2,
    "1.20",
    "0xa",
    "+10",
    "-1",
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    data = [{ ...bucket, cost_micros: invalid }];
    await expect(readTokenAnalytics(null, "start", "end")).rejects.toThrow(
      "Invalid token aggregate"
    );
  }
  data = [{ ...bucket, unknown: 1 }];
  await expect(readTokenAnalytics(null, "start", "end")).rejects.toThrow("Invalid token aggregate");
  data = [{ ...bucket, cost_micros: Number.MAX_SAFE_INTEGER }, bucket];
  await expect(readTokenAnalytics(null, "start", "end")).rejects.toThrow("Invalid token aggregate");
});

test("only a missing owner RPC can fall back to tokens without cost", async () => {
  const calls: string[] = [];
  restore = spyOn(supabaseAdmin, "rpc").mockImplementation((name) => {
    calls.push(name);
    return {
      range: async () =>
        name === "admin_token_analytics"
          ? { data: [bucket], error: null }
          : { error: { code: "PGRST202" }, data: null },
    } as never;
  });
  expect((await readTokenAnalytics("owner", "start", "end"))[0]).toMatchObject({
    costMicros: null,
    reasoning: null,
    cached: 5,
  });
  await expect(readTokenAnalytics(null, "start", "end")).rejects.toThrow(
    "Token aggregation failed"
  );
  expect(calls).toEqual([
    "admin_usage_analytics",
    "admin_token_analytics",
    "admin_usage_analytics",
  ]);
});

test("per-user reports fetch one extra row for pagination and only return the allowed fields", async () => {
  const ownerId = "00000000-0000-4000-8000-000000000065";
  const data = Array(21).fill({ ...bucket, owner_id: ownerId, email: "private" });
  const range = mock(async (_from: number, _to: number) => ({ data, error: null }));
  const rpc = spyOn(supabaseAdmin, "rpc").mockImplementation(() => ({ range }) as never);
  restore = rpc;
  const query = { start: "start", end: "end", offset: 20, model: null, surface: "strata" };
  const page = await readUsageProfiles(query);
  expect(rpc).toHaveBeenCalledWith("admin_usage_profiles", {
    p_since: "start",
    p_until: "end",
    p_model: null,
    p_surface: "strata",
  });
  expect(range).toHaveBeenCalledWith(20, 40);
  expect(page.hasMore).toBe(true);
  expect(page.profiles).toHaveLength(20);
  expect(page.profiles[0]).toEqual({ ownerId, input: 10, output: 1, calls: 1, costMicros: 456 });
  data.pop();
  expect((await readUsageProfiles(query)).hasMore).toBe(false);
  data[0] = { ...data[0], owner_id: "invalid" };
  await expect(readUsageProfiles(query)).rejects.toThrow();
});
