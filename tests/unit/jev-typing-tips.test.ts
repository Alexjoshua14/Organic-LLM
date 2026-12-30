import type { TipAnswer, TipPayload } from "@/lib/experiments/jev-typing/tips/engine";
import type { InputEvent, TipContext, TipId } from "@/lib/experiments/jev-typing/tips/types";

import { describe, expect, test } from "bun:test";

import { GateCache } from "@/lib/experiments/jev-typing/gate-cache";
import {
  TIP_IGNORE_MS,
  TipEngine,
  buildTipPayload,
} from "@/lib/experiments/jev-typing/tips/engine";
import { handleJevTip, tipDecisionState } from "@/lib/experiments/jev-typing/tips/handler";
import {
  LONG_PAUSE_MS,
  TIP_MODULES,
  TYPING_PAUSE_MS,
  contentWords,
  deleteBursts,
} from "@/lib/experiments/jev-typing/tips/modules";
import { TIP_IDS } from "@/lib/experiments/jev-typing/tips/types";

const ev = (...kinds: InputEvent["kind"][]): InputEvent[] =>
  kinds.map((kind, i) => ({ kind, at: i * 100 }));

const ctx = (patch: Partial<TipContext>): TipContext => ({
  draft: "",
  events: [],
  pauseMs: TYPING_PAUSE_MS,
  sendKey: "enter",
  thread: [],
  ...patch,
});

describe("tip triggers", () => {
  test("send key: repeated Enter on a one-line draft, only when Shift+Enter sends", () => {
    const events = ev("insert", "insert", "enter", "enter");
    const trigger = TIP_MODULES["send-key"].trigger;

    expect(trigger(ctx({ draft: "hi there\n\n", events, sendKey: "shift-enter" }))).toBe("default");
    expect(trigger(ctx({ draft: "hi there\n\n", events, sendKey: "enter" }))).toBeNull();
    expect(trigger(ctx({ draft: "a\nb\n", events, sendKey: "shift-enter" }))).toBeNull();
  });

  test("rabbit hole: open-ended questions only", () => {
    const trigger = TIP_MODULES["rabbit-hole"].trigger;

    expect(trigger(ctx({ draft: "Why did the Bronze Age collapse so suddenly" }))).toBe("default");
    expect(trigger(ctx({ draft: "Fix the bug?" }))).toBeNull();
  });

  test("off-topic: low word overlap with the thread", () => {
    const thread = [
      { role: "user" as const, text: "Designing memory trust features and retrieval" },
    ];
    const trigger = TIP_MODULES["off-topic"].trigger;

    expect(
      trigger(ctx({ draft: "What sourdough starter hydration works best for baking", thread }))
    ).toBe("default");
    expect(
      trigger(ctx({ draft: "How should memory retrieval explain trust to people", thread }))
    ).toBeNull();
  });

  test("struggling: rounds of type-then-delete", () => {
    const events = ev(
      "insert",
      "insert",
      "delete",
      "delete",
      "delete",
      "insert",
      "delete",
      "delete",
      "delete"
    );

    expect(deleteBursts(events)).toBe(2);
    expect(TIP_MODULES.struggling.trigger(ctx({ events, pauseMs: LONG_PAUSE_MS }))).toBe("default");
    expect(TIP_MODULES.struggling.trigger(ctx({ events: ev("insert", "delete") }))).toBeNull();
  });

  test("memory: save vs recall variants", () => {
    const trigger = TIP_MODULES.memory.trigger;

    expect(trigger(ctx({ draft: "Remember that I'm vegetarian" }))).toBe("save");
    expect(trigger(ctx({ draft: "Like you mentioned last time, the plan" }))).toBe("recall");
    expect(trigger(ctx({ draft: "Plain question" }))).toBeNull();
  });

  test("content words drop stopwords and short words", () => {
    expect([...contentWords("What about the sourdough's crumb")]).toEqual(["sourdough", "crumb"]);
  });
});

describe("buildTipPayload", () => {
  test("events-only tips never carry the draft or thread; gaps replace timestamps", () => {
    const payload = buildTipPayload({
      tipId: "struggling",
      variant: "default",
      events: [
        { kind: "insert", at: 1000 },
        { kind: "delete", at: 1250 },
      ],
      draft: "private words",
      thread: [{ role: "user", text: "thread" }],
    });

    expect(payload).toEqual({
      tipId: "struggling",
      variant: "default",
      events: [
        { k: "insert", dt: 0 },
        { k: "delete", dt: 250 },
      ],
    });
  });

  test("the off-topic tip carries the draft and the thread", () => {
    const payload = buildTipPayload({
      tipId: "off-topic",
      variant: "default",
      events: [],
      draft: "d",
      thread: [{ role: "user", text: "t" }],
    });

    expect(payload.draft).toBe("d");
    expect(payload.thread).toEqual([{ role: "user", text: "t" }]);
  });
});

function fakeClock() {
  let now = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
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
        timers = timers.filter((t) => t.id !== id);
      },
    },
    async advance(ms: number) {
      now += ms;
      const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at);

      timers = timers.filter((t) => t.at > now);
      for (const timer of due) timer.fn();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

function engineHarness(probability = 0.9, enabled: TipId[] = ["memory"]) {
  const { clock, advance } = fakeClock();
  const asked: TipPayload[] = [];
  let dismissedStore: TipId[] = [];
  const engine = new TipEngine(
    async (payload): Promise<TipAnswer> => {
      asked.push(payload);

      return { ok: true, probability, costUsd: 0.00001, ms: 120 };
    },
    { enabled: new Set(enabled), threshold: 0.6, sendKey: "enter", thread: [] },
    [],
    (dismissed) => {
      dismissedStore = dismissed;
    },
    clock
  );

  const type = (draft: string) => {
    engine.setDraft(draft);
    engine.input("insert");
  };

  return { engine, asked, advance, type, dismissed: () => dismissedStore };
}

describe("TipEngine", () => {
  test("asks only after a pause, never during fast typing", async () => {
    const h = engineHarness();

    h.type("Remember that I");
    await h.advance(300);
    h.type("Remember that I like tea");
    await h.advance(300);
    expect(h.asked).toHaveLength(0);

    await h.advance(TYPING_PAUSE_MS);
    expect(h.asked).toHaveLength(1);
    expect(h.engine.getState().shown?.id).toBe("memory");
    expect(h.engine.getState().totalCostUsd).toBeCloseTo(0.00001, 10);
  });

  test("below the threshold nothing shows, and the same draft is not asked twice", async () => {
    const h = engineHarness(0.3);

    h.type("Remember that I like tea");
    await h.advance(TYPING_PAUSE_MS);
    h.engine.input("insert"); // same draft text, new pause
    await h.advance(TYPING_PAUSE_MS);

    expect(h.asked).toHaveLength(1);
    expect(h.engine.getState().shown).toBeNull();
  });

  test("a dismissed tip never returns, and the dismissal is persisted", async () => {
    const h = engineHarness();

    h.type("Remember that I like tea");
    await h.advance(TYPING_PAUSE_MS);
    h.engine.dismiss();
    expect(h.dismissed()).toEqual(["memory"]);

    h.type("Remember that I like coffee");
    await h.advance(TYPING_PAUSE_MS);
    expect(h.asked).toHaveLength(1);
    expect(h.engine.getState().stats.memory.dismisses).toBe(1);
  });

  test("an ignored tip hides and cools down", async () => {
    const h = engineHarness();

    h.type("Remember that I like tea");
    await h.advance(TYPING_PAUSE_MS);
    await h.advance(TIP_IGNORE_MS);
    expect(h.engine.getState().shown).toBeNull();
    expect(h.engine.getState().stats.memory.ignores).toBe(1);

    h.type("Remember that I like coffee");
    await h.advance(TYPING_PAUSE_MS);
    expect(h.asked).toHaveLength(1); // still cooling down
  });

  test("accept counts and hides", async () => {
    const h = engineHarness();

    h.type("Remember that I like tea");
    await h.advance(TYPING_PAUSE_MS);
    h.engine.accept("keep");

    expect(h.engine.getState().shown).toBeNull();
    expect(h.engine.getState().stats.memory).toMatchObject({ shows: 1, accepts: 1 });
  });

  test("disabled tips are never triggered", async () => {
    const h = engineHarness(0.9, ["rabbit-hole"]);

    h.type("Remember that I like tea");
    await h.advance(TYPING_PAUSE_MS);
    expect(h.asked).toHaveLength(0);
  });
});

describe("tipDecisionState", () => {
  test("drops a draft sent for an events-only tip", () => {
    const state = tipDecisionState({
      tipId: "struggling",
      variant: "default",
      events: [{ k: "delete", dt: 40 }],
      draft: "should not be forwarded",
    });

    expect(JSON.stringify(state)).not.toContain("forwarded");
    expect(state.events).toBe("delete+40ms");
  });
});

describe("handleJevTip", () => {
  test("returns Jev's confidence with ZDR forced and records usage after the response", async () => {
    const decideCalls: unknown[] = [];
    const after: (() => Promise<void>)[] = [];
    const recorded: unknown[] = [];
    const res = await handleJevTip(
      new Request("http://local/api", {
        method: "POST",
        body: JSON.stringify({
          tipId: "memory",
          variant: "save",
          events: [{ k: "insert", dt: 0 }],
          draft: "Remember that I like tea",
        }),
      }),
      {
        clerkUserId: async () => "clerk",
        readLabProfileId: async () => "sb",
        requirePlanBudget: async () => null,
        gateCache: new GateCache(),
        afterResponse: (task) => after.push(task),
        recordUsage: async (args) => {
          recorded.push(args);
        },
        decide: async (args) => {
          decideCalls.push(args);

          return {
            answers: { show: { type: "boolean", probability: 0.82 } },
            providerMetadata: { gateway: { cost: 0.000004 } },
          };
        },
      }
    );
    const body = await res.json();

    expect(body).toMatchObject({ ok: true, show: true, probability: 0.82, costUsd: 0.000004 });
    expect(decideCalls[0]).toMatchObject({
      model: "typesafe-ai/jev",
      providerOptions: { gateway: { zeroDataRetention: true } },
    });
    await after[0]();
    expect(recorded[0]).toMatchObject({ operation: "experiments/jev-typing/tip/memory" });
  });

  test("every tip id has a module", () => {
    for (const id of TIP_IDS) expect(TIP_MODULES[id].id).toBe(id);
  });
});
