import { describe, expect, test } from "bun:test";

import { GateCache } from "@/lib/experiments/jev-typing/gate-cache";
import { handleJevTyping } from "@/lib/experiments/jev-typing/handler";
import { decideQuestions, normalizeTypingAnswers } from "@/lib/experiments/jev-typing/questions";
import { DecisionScheduler, WORD_PAUSE_MS } from "@/lib/experiments/jev-typing/scheduler";
import {
  ACTIVE_GRACE_MS,
  TypingTelemetry,
  percentile,
} from "@/lib/experiments/jev-typing/telemetry";

describe("percentile", () => {
  test("nearest rank", () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1);

    expect(percentile(sorted, 50)).toBe(50);
    expect(percentile(sorted, 95)).toBe(95);
    expect(percentile(sorted, 99)).toBe(99);
    expect(percentile([7], 99)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });
});

describe("TypingTelemetry", () => {
  test("DPS counts applied decisions in the last second only", () => {
    const t = new TypingTelemetry();

    t.dispatch(1, 3, 0);
    t.dispatch(2, 4, 100);
    t.dispatch(3, 5, 200);
    t.settle(1, 300, { outcome: "ok" });
    t.settle(2, 1_250, { outcome: "ok" });
    t.settle(3, 1_260, { outcome: "stale" });

    const snap = t.snapshot(1_400);

    expect(snap.dps).toBe(1);
    expect(snap.inFlight).toBe(0);
    expect(snap.successRate).toBe(1);
    expect(snap.outcomes).toEqual({ ok: 2, stale: 1, error: 0, aborted: 0 });
  });

  test("success rate excludes aborts; cost sums; latency split averages", () => {
    const t = new TypingTelemetry();

    t.dispatch(1, 1, 0);
    t.dispatch(2, 1, 0);
    t.dispatch(3, 1, 0);
    t.settle(1, 200, { outcome: "ok", costUsd: 0.0001, serverMs: 150, gateMs: 10, modelMs: 130 });
    t.settle(2, 100, { outcome: "error", costUsd: 0.00005 });
    t.settle(3, 50, { outcome: "aborted" });

    const snap = t.snapshot(300);

    expect(snap.successRate).toBe(0.5);
    expect(snap.totalCostUsd).toBeCloseTo(0.00015, 10);
    expect(snap.meanMs).toBe(200);
    expect(snap.split).toEqual({ networkMs: 50, gateMs: 10, modelMs: 130 });
  });

  test("active time counts gaps up to the grace window, so idle does not dilute $/s", () => {
    const t = new TypingTelemetry();

    t.keystroke(0);
    t.keystroke(500);
    t.keystroke(60_000); // a minute idle adds only the grace window
    t.dispatch(1, 1, 60_100);
    t.settle(1, 60_200, { outcome: "ok", costUsd: 0.001 });

    const snap = t.snapshot(60_200);

    expect(snap.activeMs).toBe(500 + ACTIVE_GRACE_MS + 100 + 100);
    expect(snap.costPerSecUsd).toBeCloseTo(0.001 / ((500 + ACTIVE_GRACE_MS + 200) / 1000), 10);
  });

  test("cost per decision and mean tokens", () => {
    const t = new TypingTelemetry();

    t.dispatch(1, 1, 0);
    t.dispatch(2, 1, 0);
    t.settle(1, 100, { outcome: "ok", costUsd: 0.00002, inputTokens: 300, outputTokens: 4 });
    t.settle(2, 100, { outcome: "ok", costUsd: 0.00004, inputTokens: 500, outputTokens: 6 });

    const snap = t.snapshot(200);

    expect(snap.costPerDecisionUsd).toBeCloseTo(0.00003, 10);
    expect(snap.tokens).toEqual({ input: 400, output: 5 });
  });

  test("a late settle for an unknown or settled seq is ignored", () => {
    const t = new TypingTelemetry();

    t.dispatch(1, 1, 0);
    t.settle(1, 10, { outcome: "ok" });
    t.settle(1, 20, { outcome: "error" });
    t.settle(99, 20, { outcome: "ok" });

    expect(t.snapshot(30).outcomes).toEqual({ ok: 1, stale: 0, error: 0, aborted: 0 });
  });
});

function fakeClock() {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;

  return {
    clock: {
      now: () => now,
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextId++;

        timers.push({ at: now + ms, fn, id });

        return id;
      },
      clearTimeout: (id: unknown) => {
        const i = timers.findIndex((t) => t.id === id);

        if (i >= 0) timers.splice(i, 1);
      },
    },
    advance(ms: number) {
      now += ms;
      for (const timer of timers.filter((t) => t.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.fn();
      }
    },
  };
}

type Deferred = { text: string; signal: AbortSignal; resolve: (v: string) => void };

function harness(
  options: {
    minIntervalMs?: number;
    maxInFlight?: number;
    abortSuperseded?: boolean;
    wordGate?: boolean;
    cache?: boolean;
  } = {}
) {
  const { clock, advance } = fakeClock();
  const calls: Deferred[] = [];
  const applied: string[] = [];
  const telemetry = new TypingTelemetry();
  const scheduler = new DecisionScheduler<string>(
    (text, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
        calls.push({ text, signal, resolve: (value) => resolve({ ok: true, value }) });
      }),
    (value) => applied.push(value),
    telemetry,
    {
      minIntervalMs: options.minIntervalMs ?? 100,
      maxInFlight: options.maxInFlight ?? 2,
      abortSuperseded: options.abortSuperseded ?? false,
      timeoutMs: 60_000,
      wordGate: options.wordGate ?? false,
      cache: options.cache ?? false,
    },
    clock
  );

  return { scheduler, calls, applied, telemetry, advance };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("DecisionScheduler", () => {
  test("throttles to the rate cap and sends only the latest draft", async () => {
    const h = harness({ minIntervalMs: 100 });

    h.scheduler.push("hh");
    h.scheduler.push("hhe");
    h.scheduler.push("hhel");
    expect(h.calls.map((c) => c.text)).toEqual(["hh"]);

    h.advance(100);
    expect(h.calls.map((c) => c.text)).toEqual(["hh", "hhel"]);

    h.advance(100); // nothing new typed
    expect(h.calls).toHaveLength(2);
  });

  test("holds at the in-flight cap and resumes when one settles", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 1 });

    h.scheduler.push("aa");
    h.scheduler.push("aab");
    expect(h.calls).toHaveLength(1);

    h.calls[0].resolve("A");
    await flush();
    expect(h.calls.map((c) => c.text)).toEqual(["aa", "aab"]);
    expect(h.applied).toEqual(["A"]);
  });

  test("latest wins: an older response landing late is stale, not applied", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 2 });

    h.scheduler.push("aa");
    h.scheduler.push("aab");
    h.calls[1].resolve("AB");
    await flush();
    h.calls[0].resolve("A");
    await flush();

    expect(h.applied).toEqual(["AB"]);
    expect(h.telemetry.snapshot(0).outcomes).toMatchObject({ ok: 1, stale: 1 });
  });

  test("abortSuperseded aborts older requests when a newer one goes out", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 1, abortSuperseded: true });

    h.scheduler.push("aa");
    h.scheduler.push("aab");
    expect(h.calls[0].signal.aborted).toBe(true);
    expect(h.calls).toHaveLength(2);
    await flush();
    expect(h.telemetry.snapshot(0).outcomes.aborted).toBe(1);
  });

  test("an empty draft is never sent, and pause cancels open work", async () => {
    const h = harness({ minIntervalMs: 0 });

    h.scheduler.push("   ");
    expect(h.calls).toHaveLength(0);

    h.scheduler.push("xx");
    h.scheduler.setPaused(true);
    expect(h.calls[0].signal.aborted).toBe(true);
    h.scheduler.push("xxy");
    expect(h.calls).toHaveLength(1);
  });
});

describe("DecisionScheduler refresh", () => {
  test("a preset switch aborts open requests and their late answers are dropped", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 4 });

    h.scheduler.push("hi there");
    h.scheduler.refresh("hi there");
    expect(h.calls.map((c) => c.text)).toEqual(["hi there", "hi there"]);
    expect(h.calls[0].signal.aborted).toBe(true);

    h.calls[0].resolve("OLD");
    await flush();
    expect(h.applied).toEqual([]);

    h.calls[1].resolve("NEW");
    await flush();
    expect(h.applied).toEqual(["NEW"]);
    expect(h.telemetry.snapshot(0).outcomes).toMatchObject({ ok: 1, aborted: 1, stale: 0 });
  });

  test("an answer from before the refresh is not remembered for the new preset", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 8, cache: true });

    h.scheduler.push("hi there");
    h.scheduler.refresh("hi there");
    h.calls[0].resolve("OLD");
    await flush();

    h.scheduler.push("hi there!");
    h.scheduler.push("hi there");
    // Both go out: had "OLD" been cached, the retyped "hi there" would be a hit, not a call.
    expect(h.calls.map((c) => c.text)).toEqual(["hi there", "hi there", "hi there!", "hi there"]);
    expect(h.applied).toEqual([]);
    expect(h.telemetry.snapshot(0).cacheHits).toBe(0);
  });

  test("aborted requests no longer hold an in-flight slot", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 1 });

    h.scheduler.push("aa");
    expect(h.scheduler.inFlight).toBe(1);
    h.scheduler.refresh("aa");
    expect(h.calls).toHaveLength(2);
    expect(h.scheduler.inFlight).toBe(1);
    await flush();
    expect(h.scheduler.inFlight).toBe(1);
  });
});

describe("DecisionScheduler cost gates", () => {
  test("word gate holds mid-word drafts until a boundary or a pause", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 8, wordGate: true });

    h.scheduler.push("hel");
    h.scheduler.push("hello");
    expect(h.calls).toHaveLength(0);

    h.scheduler.push("hello ");
    expect(h.calls.map((c) => c.text)).toEqual(["hello "]);

    h.scheduler.push("hello wo");
    expect(h.calls).toHaveLength(1);
    h.advance(WORD_PAUSE_MS);
    expect(h.calls.map((c) => c.text)).toEqual(["hello ", "hello wo"]);
  });

  test("whitespace-only changes and one-character drafts never call", () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 8 });

    h.scheduler.push("a");
    expect(h.calls).toHaveLength(0);
    h.scheduler.push("hi there");
    h.scheduler.push("hi  there ");
    expect(h.calls).toHaveLength(1);
  });

  test("a draft decided before is answered from the cache after a backspace", async () => {
    const h = harness({ minIntervalMs: 0, maxInFlight: 8, cache: true });

    h.scheduler.push("hi there");
    h.calls[0].resolve("A");
    await flush();
    h.scheduler.push("hi there!");
    h.scheduler.push("hi there");

    expect(h.calls).toHaveLength(2);
    expect(h.applied).toEqual(["A", "A"]);
    expect(h.telemetry.snapshot(0).cacheHits).toBe(1);
    // The "!" answer landing after the cache hit is stale, not applied over it.
    h.calls[1].resolve("B");
    await flush();
    expect(h.applied).toEqual(["A", "A"]);
  });
});

describe("normalizeTypingAnswers", () => {
  test("maps booleans and choices in question order", () => {
    const rows = normalizeTypingAnswers("compose", {
      intent: { choice: "make", probabilities: { ask: 0.1, make: 0.7, explore: 0.15, chat: 0.05 } },
      effort: { choice: "high" },
      search: { probability: 0.2 },
    });

    expect(rows.map((r) => r.id)).toEqual(["intent", "effort", "search", "ready"]);
    expect(rows[0]).toMatchObject({ value: "make", kind: "choice" });
    expect(rows[1].options.find((o) => o.key === "high")?.probability).toBe(1);
    expect(rows[2]).toMatchObject({ value: "false" });
    // A missing boolean reads as no.
    expect(rows[3].options[0]).toEqual({ key: "true", probability: 0 });
  });

  test("decide questions drop display labels", () => {
    const questions = decideQuestions("ready");

    expect(Object.keys(questions)).toEqual(["ready"]);
    expect("label" in questions.ready).toBe(false);
  });
});

describe("GateCache", () => {
  test("reuses a pass until it expires", () => {
    let now = 0;
    const cache = new GateCache(1_000, () => now);

    cache.set("clerk", "sb");
    expect(cache.get("clerk")).toBe("sb");
    now = 1_000;
    expect(cache.get("clerk")).toBeNull();
  });
});

describe("handleJevTyping", () => {
  const request = (body: unknown) =>
    new Request("http://local/api", { method: "POST", body: JSON.stringify(body) });

  function deps(overrides: Partial<Parameters<typeof handleJevTyping>[1]> = {}) {
    const recorded: unknown[] = [];
    const after: (() => Promise<void>)[] = [];
    const calls: { gate: number; decide: unknown[] } = { gate: 0, decide: [] };

    return {
      recorded,
      after,
      calls,
      deps: {
        clerkUserId: async () => "clerk_1",
        readLabProfileId: async () => {
          calls.gate += 1;

          return "sb_1";
        },
        requirePlanBudget: async () => null,
        gateCache: new GateCache(),
        afterResponse: (task: () => Promise<void>) => after.push(task),
        recordUsage: async (args: unknown) => {
          recorded.push(args);
        },
        decide: async (args: unknown) => {
          calls.decide.push(args);

          return {
            answers: { ready: { type: "boolean", probability: 0.9 } },
            usage: { inputTokens: 40, outputTokens: 2, totalTokens: 42 },
            providerMetadata: { gateway: { cost: "0.000012" } },
          };
        },
        ...overrides,
      },
    };
  }

  test("decides with ZDR forced, reports cost and timings, records usage after the response", async () => {
    const h = deps();
    const res = await handleJevTyping(request({ text: "hello there", preset: "ready" }), h.deps);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.answers[0]).toMatchObject({ id: "ready", value: "true" });
    expect(body.costUsd).toBeCloseTo(0.000012, 12);
    expect(body.timings.gateCached).toBe(false);
    expect(h.calls.decide[0]).toMatchObject({
      model: "typesafe-ai/jev",
      providerOptions: { gateway: { zeroDataRetention: true } },
      maxRetries: 0,
    });
    expect(h.recorded).toHaveLength(0);
    await h.after[0]();
    expect(h.recorded).toHaveLength(1);
  });

  test("the gate check is cached across calls", async () => {
    const h = deps();

    await handleJevTyping(request({ text: "a", preset: "ready" }), h.deps);
    const res = await handleJevTyping(request({ text: "ab", preset: "ready" }), h.deps);

    expect(h.calls.gate).toBe(1);
    expect((await res.json()).timings.gateCached).toBe(true);
  });

  test("forbids accounts without lab access and rejects bad bodies", async () => {
    const denied = deps({ readLabProfileId: async () => null });

    expect(
      (await handleJevTyping(request({ text: "a", preset: "ready" }), denied.deps)).status
    ).toBe(403);
    expect(
      (await handleJevTyping(request({ text: "", preset: "ready" }), deps().deps)).status
    ).toBe(400);
    expect(
      (await handleJevTyping(request({ text: "a", preset: "nope" }), deps().deps)).status
    ).toBe(400);
  });

  test("a Jev failure is a 502 without the draft in the message", async () => {
    const h = deps({
      decide: async () => {
        throw new Error("secret draft text");
      },
    });
    const res = await handleJevTyping(
      request({ text: "secret draft text", preset: "ready" }),
      h.deps
    );
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});
