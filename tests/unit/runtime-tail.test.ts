import { describe, expect, test, mock, beforeEach, afterEach } from "bun:test";

mock.module("server-only", () => ({}));

const {
  recordMemorySearchAvailability,
  seedMemoryAvailabilityCacheForTests,
  resetMemoryAvailabilityCacheForTests,
  setMemoryAvailabilityProbeForTests,
  getMemoryAvailabilityCached,
  flushMemoryAvailabilityRefreshForTests,
} = await import("@/lib/runtime/memory-availability");
const { appendTurnSystemTail } = await import("@/lib/system-prompt/runtime-tail");
const { appendCurrentDate } = await import("@/lib/system-prompt/current-date");

describe("appendTurnSystemTail", () => {
  const now = new Date("2026-12-13T08:37:12.345Z");

  beforeEach(() => {
    resetMemoryAvailabilityCacheForTests();
    setMemoryAvailabilityProbeForTests(null);
  });

  afterEach(() => {
    resetMemoryAvailabilityCacheForTests();
    setMemoryAvailabilityProbeForTests(null);
  });

  test("newer recall evidence wins if a stale health probe completes last", async () => {
    setMemoryAvailabilityProbeForTests(async () => "available");
    expect(getMemoryAvailabilityCached()).toBe("unknown");
    recordMemorySearchAvailability("unavailable");
    await flushMemoryAvailabilityRefreshForTests();
    expect(getMemoryAvailabilityCached()).toBe("unavailable");
    recordMemorySearchAvailability("available");
    expect(getMemoryAvailabilityCached()).toBe("available");
  });

  test("appends date then runtime after the stable prefix", () => {
    seedMemoryAvailabilityCacheForTests("available", now.getTime());

    const { prompt, snapshot } = appendTurnSystemTail("Base prompt", {
      modelRoute: "anthropic/claude-sonnet-5.5",
      now,
      env: {
        ORGANIC_DEPLOYMENT: "aetherion",
        ORGANIC_RELEASE_SHA: "89e5c90e0adc5cf99dbdf67da963c378f1cd9f25",
        NEXT_PUBLIC_APP_VERSION: "0.29.0",
      },
      memory: "available",
    });

    const withDateOnly = appendCurrentDate("Base prompt", now);

    expect(prompt.startsWith(withDateOnly)).toBe(true);
    expect(prompt).toContain(
      "Runtime: instance=aetherion sha=89e5c90 version=0.29.0 model=anthropic/claude-sonnet-5.5 memory=available time=2026-12-13T08:00Z"
    );
    expect(snapshot?.deployment).toBe("aetherion");
    expect(prompt.indexOf("Additional Info:")).toBeGreaterThan(prompt.indexOf("Base prompt"));
    expect(prompt.indexOf("Runtime:")).toBeGreaterThan(prompt.indexOf("Additional Info:"));
  });

  test("provider context tracks the server-resolved model route", () => {
    const a = appendTurnSystemTail("P", {
      modelRoute: "openai/gpt-5",
      now,
      env: { ORGANIC_DEPLOYMENT: "local" },
      memory: "unknown",
    });
    const b = appendTurnSystemTail("P", {
      modelRoute: "google/gemini-4-neon",
      now,
      env: { ORGANIC_DEPLOYMENT: "local" },
      memory: "unknown",
    });

    expect(a.prompt).toContain("model=openai/gpt-5");
    expect(b.prompt).toContain("model=google/gemini-4-neon");
    expect(a.prompt).not.toBe(b.prompt);
  });

  test("stable prefix before Additional Info stays identical across model switches", () => {
    const a = appendTurnSystemTail("Stable persona and tools", {
      modelRoute: "openai/gpt-5",
      now,
      env: { ORGANIC_DEPLOYMENT: "local" },
      memory: "unknown",
    }).prompt;
    const b = appendTurnSystemTail("Stable persona and tools", {
      modelRoute: "google/gemini-4-neon",
      now,
      env: { ORGANIC_DEPLOYMENT: "local" },
      memory: "unknown",
    }).prompt;

    const marker = "\n\nAdditional Info:\n";

    expect(a.slice(0, a.indexOf(marker))).toBe(b.slice(0, b.indexOf(marker)));
  });

  test("feature flag off restores date-only behaviour", () => {
    const { prompt, snapshot } = appendTurnSystemTail("Base", {
      modelRoute: "openai/gpt-5",
      now,
      env: { ORGANIC_RUNTIME_SNAPSHOT_ENABLED: "false", ORGANIC_DEPLOYMENT: "aetherion" },
      memory: "available",
    });

    expect(prompt).toBe(appendCurrentDate("Base", now));
    expect(snapshot).toBeNull();
    expect(prompt).not.toContain("Runtime:");
  });

  test("memory cache returns unknown until seeded; warm reads stay under 5ms", () => {
    expect(getMemoryAvailabilityCached(now.getTime())).toBe("unknown");

    seedMemoryAvailabilityCacheForTests("available", now.getTime());

    const start = performance.now();
    const status = getMemoryAvailabilityCached(now.getTime());
    const elapsed = performance.now() - start;

    expect(status).toBe("available");
    expect(elapsed).toBeLessThan(5);
  });

  test("stale cache schedules a probe without blocking", async () => {
    let probes = 0;

    setMemoryAvailabilityProbeForTests(async () => {
      probes += 1;

      return "unavailable";
    });
    seedMemoryAvailabilityCacheForTests("available", now.getTime() - 120_000);

    const start = performance.now();
    const status = getMemoryAvailabilityCached(now.getTime());
    const elapsed = performance.now() - start;

    expect(status).toBe("available");
    expect(elapsed).toBeLessThan(5);

    await flushMemoryAvailabilityRefreshForTests();
    expect(probes).toBe(1);
    expect(getMemoryAvailabilityCached(now.getTime())).toBe("unavailable");
  });

  test("building the turn tail stays under 5ms with a warm memory cache", () => {
    seedMemoryAvailabilityCacheForTests("available", now.getTime());

    // Warm the module path once, then measure.
    appendTurnSystemTail("warm", {
      modelRoute: "openai/gpt-5",
      now,
      env: { ORGANIC_DEPLOYMENT: "local" },
      memory: "available",
    });

    const start = performance.now();
    appendTurnSystemTail("Base", {
      modelRoute: "openai/gpt-5",
      now,
      env: { ORGANIC_DEPLOYMENT: "local" },
      memory: "available",
    });
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(5);
  });
});
