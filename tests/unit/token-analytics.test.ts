import { describe, expect, mock, test } from "bun:test";

import { createTokenAnalyticsHandler } from "@/lib/api/admin-token-analytics-handler";
import {
  cacheRate,
  groupTokens,
  tokenTotals,
  dailyUsage,
  usageCost,
  surfaceLabel,
  type TokenBucket,
} from "@/lib/usage/token-analytics";
import { chatUsageOperation, chatUsageSurface, operationUsageSurface } from "@/lib/usage/surfaces";

const profileId = "00000000-0000-4000-8000-000000000001";
const requireAdmin = async () => ({ sbUserId: "owner", clerkUserId: "clerk" });
const readProfiles = async () => ({ profiles: [], hasMore: false });
const now = () => new Date("2026-11-13T12:30:00Z");
const request = (query = "") => new Request("https://app.test/api?" + query);

const row = (input: number, cached: number, unknown = 0): TokenBucket => ({
  day: "2026-11-13",
  surface: "stage",
  model: "model",
  operation: "chat",
  input,
  cached,
  uncached: input - cached - unknown,
  unknown,
  output: 10,
  calls: 1,
  costMicros: 1201,
  reasoning: 2,
});
describe("admin token analytics", () => {
  test("weights by input and excludes unknown telemetry from the cache denominator", () => {
    const totals = tokenTotals([row(100, 100), row(900, 0), row(1000, 0, 1000)]);
    expect(cacheRate(totals)).toBe(0.1);
    expect(totals.unknown).toBe(1000);
    expect(cacheRate(tokenTotals([]))).toBeNull();
    expect(cacheRate(row(100, 0, 100))).toBeNull();
  });
  test("surface/model/day grouping reconciles without counting output as input", () => {
    const rows = [row(100, 20), { ...row(200, 100), surface: "arcadia", model: "other" }];
    for (const dimension of ["surface", "model", "day", "operation"] as const) {
      expect(tokenTotals(groupTokens(rows, dimension))).toEqual(tokenTotals(rows));
    }
    expect(tokenTotals(rows).input).toBe(300);
  });
  test("maps explicit chat experiences and leaves ambiguous workers unclassified", () => {
    expect(chatUsageOperation("strata_page")).toBe("strata.chat.page");
    expect(chatUsageOperation("strata_hub")).toBe("strata.chat.hub");
    expect(chatUsageOperation()).toBe("chat");
    expect(chatUsageOperation("arcadia")).toBe("chat");
    expect(operationUsageSurface("", "/api/prototypes/strata/ingest")).toBe("stage");
    expect(operationUsageSurface("", "/api/prototypes/stratagem")).toBe("unknown");
    expect(surfaceLabel("strata")).toBe("Strata");
    expect(chatUsageSurface("strata_page")).toBe("stage");
    expect(chatUsageSurface("arcadia")).toBe("arcadia");
    expect(chatUsageSurface("rabbit_hole")).toBe("rabbit_holes");
    expect(chatUsageSurface()).toBe("chat");
    expect(operationUsageSurface("subagent_worker", "/api/chat/queue")).toBe("unknown");
  });
  test("rejects non-admins before reading telemetry", async () => {
    const read = mock(async () => []);
    const profiles = mock(readProfiles);
    for (const check of [
      async () => null,
      async () => {
        throw new Error("identity outage");
      },
      async () => ({ clerkUserId: "clerk", sbUserId: "" }),
    ]) {
      const handler = createTokenAnalyticsHandler({
        requireAdmin: check,
        read,
        readProfiles: profiles,
      });
      for (const query of [
        "days=7",
        "scope=app",
        "scope=profiles",
        "scope=profile&ownerId=" + profileId,
        "scope=invalid",
      ]) {
        const result = await handler(request(query));
        expect(result.status).toBe(403);
        expect(result.headers.get("cache-control")).toBe("no-store");
        expect(await result.json()).toEqual({ error: "Forbidden" });
      }
    }
    expect(profiles).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  test("derives owner server-side, bounds UTC days and rejects owner/all-user overrides", async () => {
    const read = mock(async (..._args: (string | null)[]) => []);
    const handler = createTokenAnalyticsHandler({
      requireAdmin,
      read,
      readProfiles,
      now,
    });
    const response = await handler(new Request("https://app.test/api?days=7"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(read).toHaveBeenCalledWith(
      "owner",
      "2026-11-07T00:00:00.000Z",
      "2026-11-13T12:30:00.000Z"
    );
    for (const query of [
      "days=1000",
      "ownerId=someone",
      "scope=all",
      "scope=profile",
      "scope=profile&ownerId=clerk_1234",
      "scope=app&ownerId=" + profileId,
      "scope=self&scope=app",
      "days=7&days=30",
      "scope=profiles&surface=bad",
      "scope=profiles&offset=01",
      "scope=profiles&offset=5",
      "scope=profiles&model=%20",
      "until=2031-01-01T00:00:00Z",
      "until=2026-11-11T12:00:00Z",
      "scope=profiles&model=" + "a".repeat(257),
    ]) {
      expect((await handler(new Request(`https://app.test/api?${query}`))).status).toBe(400);
    }
    expect(read).toHaveBeenCalledTimes(1);
  });
  test("separates app aggregates, paged profile rows and owner drill-down on one UTC window", async () => {
    const read = mock(async (..._args: (string | null)[]) => [row(100, 50)]);
    const profiles = mock(readProfiles);
    const handler = createTokenAnalyticsHandler({
      requireAdmin,
      read,
      readProfiles: profiles,
      now,
    });
    const end = "2026-11-12T23:59:58.000Z";
    const start = "2026-11-06T00:00:00.000Z";
    const params = "&days=7&until=" + end;
    const app = await handler(request("scope=app" + params));
    expect(await app.json()).toEqual({ start, end, rows: [row(100, 50)] });
    expect(read).toHaveBeenCalledWith(null, start, end);
    expect(profiles).not.toHaveBeenCalled();
    const result = await handler(
      request("scope=profiles&offset=20&surface=strata&model=test%2Fmodel" + params)
    );
    expect(await result.json()).toEqual({ start, end, profiles: [], hasMore: false });
    expect(profiles).toHaveBeenCalledWith({
      start,
      end,
      offset: 20,
      surface: "strata",
      model: "test/model",
    });
    await handler(request("scope=profile&ownerId=" + profileId + params));
    expect(read).toHaveBeenLastCalledWith(profileId, start, end);
    expect(read).toHaveBeenCalledTimes(2);
  });
  test("counts cost-only events and never invents spend or reasoning on legacy rows", () => {
    const rows = [
      row(50, 20),
      { ...row(0, 0), output: 0, reasoning: 0, costMicros: 1, operation: "search" },
    ];
    expect(tokenTotals(rows)).toMatchObject({
      costMicros: 1202,
      output: 10,
      reasoning: 2,
      calls: 2,
    });
    const daily = dailyUsage(rows, "2026-11-12T00:00:00.000Z", 3);
    expect(daily.map((r) => r.costMicros)).toEqual([0, 1202, 0]);
    expect(tokenTotals(daily)).toEqual(tokenTotals(rows));
    const legacy = { ...rows[0], reasoning: null, costMicros: null };
    expect(tokenTotals([...rows, legacy])).toMatchObject({ costMicros: null, reasoning: null });
    expect(usageCost(1)).toBe("$0.000001");
    expect(usageCost(2501202, true)).toBe("$2.501202");
    expect(usageCost(2501202)).toBe("$2.50");
    expect(usageCost(null)).toBe("Unavailable");
  });
  test("database failure cannot masquerade as empty usage", async () => {
    const handler = createTokenAnalyticsHandler({
      requireAdmin,
      readProfiles: async () => {
        throw new Error("internal service detail");
      },
      read: async () => {
        throw new Error("database");
      },
    });
    expect((await handler(new Request("https://app.test/api"))).status).toBe(503);
    const error = await handler(request("scope=profiles"));
    expect(error.status).toBe(503);
    expect(await error.text()).not.toContain("internal service detail");
  });
});
