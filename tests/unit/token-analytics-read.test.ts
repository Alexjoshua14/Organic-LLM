import { afterEach, expect, mock, spyOn, test } from "bun:test";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { readTokenAnalytics, readUsageProfiles } from "@/data/supabase/token-analytics";

let restore: { mockRestore(): void } | undefined;
let restoreFrom: { mockRestore(): void } | undefined;
afterEach(() => {
  restore?.mockRestore();
  restoreFrom?.mockRestore();
  restore = undefined;
  restoreFrom = undefined;
});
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

const profileA = "00000000-0000-4000-8000-000000000065";
const profileB = "00000000-0000-4000-8000-000000000066";
const event = {
  created_at: "2026-11-12T23:59:00-03:00",
  surface: "stage",
  operation: "chat",
  route: "/api/chat",
  model_id: "test",
  owner_id: profileA,
  input_tokens: 10,
  output_tokens: 1,
  cached_input_tokens: 5,
  cache_reported: true,
  reasoning_tokens: 1,
  audio_input_tokens: 0,
  audio_output_tokens: 0,
  cost_usd: "0.000456",
};
const query = { start: "start", end: "end", model: null, surface: null, offset: 0 };
function fakeLedger(rows: Record<string, unknown>[], count = rows.length) {
  const columns: string[] = [];
  const filters: string[][] = [];
  const builder = {
    select: (value: string) => {
      columns.push(value);
      return builder;
    },
    eq: (key: string, value: string) => {
      filters.push([key, value]);
      return builder;
    },
    gte: (key: string, value: string) => {
      filters.push([key, value]);
      return builder;
    },
    lt: (key: string, value: string) => {
      filters.push([key, value]);
      return builder;
    },
    order: () => builder,
    range: mock(async (start: number) => ({
      data: rows.slice(start, start + 1),
      count,
      error: null,
    })),
  };
  restoreFrom = spyOn(supabaseAdmin, "from").mockImplementation(() => builder as never);
  return { columns, filters, range: builder.range };
}
function missingReport(code = "PGRST202") {
  restore = spyOn(supabaseAdmin, "rpc").mockImplementation(
    () => ({ range: async () => ({ error: { code }, data: null }) }) as never
  );
}
test("small deployments retain exact costs before the migration without exposing profile IDs", async () => {
  missingReport();
  const { columns, filters, range } = fakeLedger([
    event,
    { ...event, cost_usd: 0.000001, cache_reported: null, owner_id: profileB },
  ]);
  const app = await readTokenAnalytics(null, "start", "end");
  expect(app).toEqual([
    {
      day: "2026-11-13",
      surface: "strata",
      model: "test",
      operation: "chat",
      input: 20,
      cached: 5,
      uncached: 5,
      unknown: 10,
      output: 2,
      reasoning: 2,
      costMicros: 457,
      calls: 2,
    },
  ]);
  expect(columns.join()).not.toContain("owner_id");
  expect(filters).toContainEqual(["created_at", "start"]);
  expect(filters).toContainEqual(["created_at", "end"]);
  expect(range).toHaveBeenCalledTimes(2);
  await readTokenAnalytics(profileA, "start", "end");
  expect(filters).toContainEqual(["owner_id", profileA]);
});
test("legacy profile ranking mirrors Strata operation, surface and model filters", async () => {
  missingReport();
  const { columns, filters } = fakeLedger([
    event,
    {
      ...event,
      operation: "llm/strata-link-block-summary",
      surface: null,
      owner_id: profileB,
      cost_usd: 0.2,
    },
    { ...event, operation: "other", route: null, surface: "chat", cost_usd: 2 },
    {
      ...event,
      route: "/api/prototypes/strata",
      operation: null,
      owner_id: profileB,
      cost_usd: "0.000003",
      audio_input_tokens: 2,
      audio_output_tokens: 10,
    },
  ]);
  const result = await readUsageProfiles({ ...query, surface: "strata", model: "test" });
  expect(result).toEqual({
    hasMore: false,
    profiles: [
      { ownerId: profileB, costMicros: 200003, calls: 2, input: 22, output: 12 },
      { ownerId: profileA, costMicros: 456, calls: 1, input: 10, output: 1 },
    ],
  });
  expect(columns[0]).toContain("owner_id");
  expect(filters).toContainEqual(["model_id", "test"]);
});
test("never bypasses permission errors or accepts partial fallback results", async () => {
  missingReport("42501");
  const { range } = fakeLedger([event], 3);
  await expect(readTokenAnalytics(null, "start", "end")).rejects.toThrow(
    "Token aggregation failed"
  );
  await expect(readUsageProfiles(query)).rejects.toThrow("Profile aggregation failed");
  expect(range).not.toHaveBeenCalled();
  restore?.mockRestore();
  missingReport();
  await expect(readTokenAnalytics(null, "start", "end")).rejects.toThrow("Incomplete usage read");
  await expect(readUsageProfiles(query)).rejects.toThrow("Incomplete usage read");
});
test("large deployments can fall back to owner tokens without cost but never partial app results", async () => {
  const calls: string[] = [];
  fakeLedger([event], 5001);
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
    "Usage migration required"
  );
  await expect(readUsageProfiles(query)).rejects.toThrow("Usage migration required");
  expect(calls).toEqual([
    "admin_usage_analytics",
    "admin_token_analytics",
    "admin_usage_analytics",
    "admin_usage_profiles",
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
