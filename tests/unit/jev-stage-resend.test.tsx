import { afterEach, expect, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import { useJevStage } from "@/components/jev-stage/use-jev-stage";
import { emptyJevStageBundle } from "@/lib/jev-stage/schema";

const originalFetch = globalThis.fetch;
const encoder = new TextEncoder();

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

function line(event: unknown) {
  return encoder.encode(`${JSON.stringify(event)}\n`);
}

function ndjson(events: unknown[]) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const event of events) controller.enqueue(line(event));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "application/x-ndjson" } }
  );
}

/** A stream that opens, sends one event, then loses the connection. */
function dropped(event: unknown) {
  let pulls = 0;

  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(line(event));
        else controller.error(new TypeError("Network connection lost"));
      },
    }),
    { headers: { "Content-Type": "application/x-ndjson" } }
  );
}

/** Serve the bundle on GET and hand each turn POST to `turn`, recording its body. */
function serve(
  turn: (body: { requestId: string; message: string }) => Response | Promise<Response>
) {
  const posts: { requestId: string; message: string }[] = [];

  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(snapshot(0));
    const body = JSON.parse(String(init.body));

    posts.push(body);
    return turn(body);
  }) as typeof fetch;

  return posts;
}

async function mount() {
  const hook = renderHook(() => useJevStage());

  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

const pending = {
  id: "approval-1",
  requestId: "request-1",
  title: "Save ticket",
  reason: "Review",
  detail: "Example",
  estimatedUsd: null,
  version: 1,
  idempotencyKey: "269b9cec-516d-4df2-9cf9-324fca2da73a",
};

function snapshot(revision: number, requestId = "", approvals: (typeof pending)[] = []) {
  const bundle = emptyJevStageBundle();
  return {
    ...bundle,
    version: revision,
    observedAt: revision,
    stage: {
      ...bundle.stage,
      revision,
      messages: requestId
        ? [
            { id: requestId, role: "user", text: "Example" },
            { id: "answer", role: "assistant", text: "Review the proposed action." },
          ]
        : [],
    },
    insights: requestId ? [{ turnId: requestId, at: new Date().toISOString() }] : [],
    approvals,
    attempts: [],
  };
}

test("losing done after save recovers the reply and its card together, without another POST", async () => {
  let saved = snapshot(0);
  let posts = 0;
  globalThis.fetch = (async (_url, init) => {
    if (init?.method !== "POST") return Response.json(saved);
    posts++;
    saved = snapshot(1, JSON.parse(String(init.body)).requestId, [pending]);
    return dropped({ type: "accepted" });
  }) as typeof fetch;
  const { result } = await mount();
  await act(async () => {
    await result.current.send("Example");
  });
  await waitFor(() => expect(result.current.state?.revision).toBe(1));
  expect(result.current.state?.messages.at(-1)?.text).toBe("Review the proposed action.");
  expect(result.current.interruption).toBeNull();
  expect(result.current.approvals).toEqual([pending]);
  expect(posts).toBe(1);
});

test("a send that never reached Jev offers Send again, which reuses the request ID", async () => {
  let attempt = 0;
  const posts = serve(() => {
    attempt += 1;
    if (attempt === 1) throw new TypeError("Failed to fetch");

    // Jev already has it: the resend comes back as still running.
    return ndjson([
      { type: "admission", phase: "queued", t: 1 },
      { type: "error", message: "Jev is still working on this message.", code: "turn_running" },
    ]);
  });
  const { result } = await mount();

  await act(async () => {
    expect(await result.current.send("What is the premise of the game?")).toBe(true);
  });
  await waitFor(() => expect(result.current.interruption?.kind).toBe("unsent"));
  expect(result.current.turnStatus).toBe("Didn’t reach Jev");
  expect(result.current.recovering).toBe(false);
  expect(result.current.submittedMessage?.text).toBe("What is the premise of the game?");

  await act(async () => {
    // The turn is running, so the resend reached Jev.
    expect(await result.current.resend()).toBe(true);
  });
  await waitFor(() => expect(result.current.interruption?.kind).toBe("checking"));
  expect(posts).toHaveLength(2);
  expect(posts[1]!.requestId).toBe(posts[0]!.requestId);
  expect(posts[1]!.message).toBe(posts[0]!.message);
  expect(result.current.interruption?.stillRunning).toBe(true);
  expect(result.current.turnStatus).toBe("Jev is still working on this · checking");
  expect(result.current.error).toBeNull();
});

test("a resend that fails again reports it didn't reach Jev and keeps Send again", async () => {
  serve(() => {
    throw new TypeError("Failed to fetch");
  });
  const { result } = await mount();

  await act(async () => {
    await result.current.send("Summarize the thread.");
  });
  await waitFor(() => expect(result.current.interruption?.kind).toBe("unsent"));
  await act(async () => {
    expect(await result.current.resend()).toBe(false);
  });
  await waitFor(() => expect(result.current.interruption?.resending).toBe(false));
  expect(result.current.interruption?.kind).toBe("unsent");
});

test("a stream that opened and then dropped keeps checking for the reply", async () => {
  serve(() => dropped({ type: "accepted" }));
  const { result } = await mount();

  await act(async () => {
    await result.current.send("Draw the export flow.");
  });
  await waitFor(() => expect(result.current.interruption?.kind).toBe("checking"));
  expect(result.current.recovering).toBe(true);
  expect(result.current.turnStatus).toBe("Reply is still coming · checking");
});

test("a busy Stage turns the message away with Send again and its reason", async () => {
  serve(() =>
    ndjson([
      { type: "admission", phase: "queued", t: 1 },
      {
        type: "error",
        message: "Stage has four active requests. Send again when one finishes.",
        code: "stage_busy",
      },
    ])
  );
  const { result } = await mount();

  await act(async () => {
    await result.current.send("One more thing.");
  });
  await waitFor(() => expect(result.current.interruption?.kind).toBe("unsent"));
  expect(result.current.interruption?.detail).toContain("four active requests");
  expect(result.current.error).toBeNull();
});

test("a resend that finishes clears the notice, and Dismiss clears it without sending", async () => {
  let attempt = 0;

  serve(({ requestId }) => {
    attempt += 1;
    if (attempt === 1) throw new TypeError("Failed to fetch");
    const saved = snapshot(1, requestId, [pending]);

    return ndjson([
      { type: "accepted" },
      { type: "done", insight: saved.insights[0], snapshot: saved, replayed: true },
    ]);
  });
  const { result } = await mount();

  await act(async () => {
    await result.current.send("Plan dinner.");
  });
  await waitFor(() => expect(result.current.interruption).not.toBeNull());
  await act(async () => {
    await result.current.resend();
  });
  await waitFor(() => expect(result.current.interruption).toBeNull());
  expect(result.current.submittedMessage).toBeNull();
  expect(result.current.approvals).toEqual([pending]);

  attempt = 0;
  await act(async () => {
    await result.current.send("Plan lunch.");
  });
  await waitFor(() => expect(result.current.interruption?.kind).toBe("unsent"));
  act(() => result.current.dismiss());
  expect(result.current.interruption).toBeNull();
  expect(result.current.submittedMessage).toBeNull();
  expect(attempt).toBe(1);
});

test("reload and reconnect reconcile cards without sending decisions, even with out-of-order GETs", async () => {
  const posts: unknown[] = [];
  let saved = snapshot(1, "request-1", [pending]);
  let delay = false;
  let finish!: (response: Response) => void;
  globalThis.fetch = (async (_url, init) => {
    if (init?.method === "POST") posts.push(init.body);
    if (delay)
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    return Response.json(saved);
  }) as typeof fetch;
  const first = await mount();
  expect(first.result.current.approvals).toEqual([pending]);
  first.unmount();
  const { result } = await mount();
  expect(result.current.approvals).toEqual([pending]);
  delay = true;
  const stale = result.current.refresh();
  delay = false;
  saved = { ...saved, version: 2, observedAt: 3 };
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  await act(async () => {
    finish(Response.json({ ...saved, version: 1, observedAt: 4, approvals: [] }));
    await stale;
  });
  expect(result.current.approvals).toEqual([pending]);
  const before = saved;
  saved = { ...saved, version: 3, approvals: [] };
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.approvals).toEqual([]);
  saved = { ...before, version: 3, observedAt: 2 };
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.approvals).toEqual([]);
  expect(posts).toEqual([]);
});

test("a decision binds the displayed version and key, then refreshes once on a cross-tab conflict", async () => {
  const posts: unknown[] = [];
  let saved = snapshot(4, "request-1", [pending]);
  globalThis.fetch = (async (_url, init) => {
    if (init?.method !== "POST") return Response.json(saved);
    posts.push(JSON.parse(String(init.body)));
    saved = { ...saved, version: 5, approvals: [] };
    return Response.json({ error: "Stage changed" }, { status: 409 });
  }) as typeof fetch;
  const { result } = await mount();
  const decide = result.current.decideApproval;
  await act(async () => {
    expect(await decide(pending.id, true, "ok")).toBe(false);
  });
  expect(result.current.approvals).toEqual([]);
  expect(result.current.error).toBe("Stage changed");
  await act(async () => {
    expect(await decide(pending.id, true, "ok")).toBe(false);
  });
  expect(posts).toEqual([
    {
      action: "decide-approval",
      id: pending.id,
      approved: true,
      note: "ok",
      version: 1,
      snapshotVersion: 4,
      idempotencyKey: pending.idempotencyKey,
    },
  ]);
});
