import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";
import { waitForElement, waitUntil } from "../helpers/wait";

import { requestEvaluation } from "@/app/admin/memory-evals/_components/eval-client";
import { EvaluationLab } from "@/app/admin/memory-evals/_components/EvaluationLab";
import { EVAL_ROUTE, summarizeRun } from "@/lib/admin/memory-evals/contracts";
import { runMemoryEvaluation } from "@/lib/evals/memory/run";
import { evaluateFictionalSuite } from "@/lib/evals/memory/suite";

const saved = await runMemoryEvaluation({ mode: "offline" });
const current = summarizeRun(saved);
const previous = {
  ...current,
  id: crypto.randomUUID(),
  metadata: { ...current.metadata, fixtureHash: "earlier-dataset" },
};
const records = [current, previous].map(({ id, mode, status, startedAt }) => ({
  id,
  mode,
  status,
  createdAt: startedAt,
}));
const firstFailure = current.cases.find((item) => item.failureCount)!;
const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

function serve(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = mock(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init)
  );
  globalThis.fetch = fetchMock as typeof fetch;
  return fetchMock;
}

function results(url: string) {
  if (url === `${EVAL_ROUTE}?offset=0`) return Response.json({ entries: records, hasMore: false });
  if (url === `${EVAL_ROUTE}/${current.id}`) return Response.json(current);
  if (url === `${EVAL_ROUTE}/${previous.id}`) return Response.json(previous);
  if (url === `${EVAL_ROUTE}/${current.id}/artifacts/${firstFailure.index}`)
    return Response.json({
      id: current.id,
      index: firstFailure.index,
      artifact: saved.cases[firstFailure.index],
    });
  throw new Error(`Unexpected route ${url}`);
}

test("history opens on held-out quality and failed evidence, with a keyboard-accessible comparison", async () => {
  const fetched = serve(results);
  const view = render(<EvaluationLab />);
  await waitForElement(() => view.queryByText("Fictional evidence"));
  expect(view.getByText("Held-out quality")).toBeTruthy();
  expect(view.getByText("Selected run metadata and targets")).toBeTruthy();
  expect(view.getByText("Targets only · no result implied")).toBeTruthy();
  expect(view.getByText(saved.cases[firstFailure.index].failures[0])).toBeTruthy();
  expect(view.getByRole("link", { name: "Export JSON" }).getAttribute("href")).toBe(
    `${EVAL_ROUTE}/${current.id}/export`
  );
  const compare = view.getByLabelText("Compare with: No comparison");
  act(() => compare.focus());
  fireEvent.keyDown(compare, { key: "ArrowDown" });
  const option = await waitForElement(() =>
    view.queryByText(previous.id)?.closest<HTMLElement>('[role="menuitemradio"]')
  );
  act(() => option.focus());
  fireEvent.keyDown(option, { key: "Enter" });
  await waitForElement(() => view.queryByText("Comparison metadata and targets"));
  expect(view.getByText(/datasets, policies, models or completion states differ/)).toBeTruthy();
  expect(fetched.mock.calls.every(([, init]) => init?.cache === "no-store")).toBe(true);
}, 15_000);

test("Organic uses the selected case and sends only a bounded question history", async () => {
  const requests: unknown[] = [];
  serve((url, init) => {
    if (url === `${EVAL_ROUTE}/${current.id}/chat`) {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ id: current.id, reply: `Answer ${requests.length}` });
    }
    return results(url);
  });
  const view = render(<EvaluationLab />);
  const ask = await waitForElement(() => view.queryByText("Ask about this case"));
  fireEvent.click(ask);
  const field = await waitForElement(() =>
    view.queryByLabelText("Question about the selected run")
  );
  const suggestion = "What evidence explains this outcome?";
  fireEvent.click(view.getByText(suggestion));
  expect((field as HTMLTextAreaElement).value).toBe(suggestion);
  expect(requests).toHaveLength(0);
  for (let i = 1; i <= 5; i++) {
    fireEvent.change(field, { target: { value: `Question ${i}` } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitForElement(() => view.queryByText(`Answer ${i}`));
  }
  expect(requests[0]).toEqual({
    question: "Question 1",
    index: firstFailure.index,
    previousQuestions: [],
  });
  expect(requests.at(-1)).toEqual({
    question: "Question 5",
    index: firstFailure.index,
    previousQuestions: ["Question 2", "Question 3", "Question 4"],
  });
});

test("a fresh denial clears previously visible results, artifacts and chat", async () => {
  let denied = false;
  serve((url) => (denied ? new Response(null, { status: 403 }) : results(url)));
  const view = render(<EvaluationLab />);
  await waitForElement(() => view.queryByText("Fictional evidence"));
  denied = true;
  fireEvent.click(view.getByRole("button", { name: "Refresh" }));
  await waitUntil(() => !!view.queryByText(/Admin access is required/));
  expect(view.queryByText("Fictional evidence")).toBeNull();
  expect(view.queryByText("Ask Organic")).toBeNull();
  expect(view.queryByText("Export JSON")).toBeNull();
});

test("default launch is offline, and retrying a lost response reuses the same idempotency key", async () => {
  const launches: { mode: string; requestId: string }[] = [];
  serve((url, init) => {
    if (url === EVAL_ROUTE) {
      launches.push(JSON.parse(String(init?.body)));
      if (launches.length === 1) throw new Error("Lost response");
      return Response.json(records[0]);
    }
    if (!launches.length && url === `${EVAL_ROUTE}?offset=0`)
      return Response.json({ entries: [], hasMore: false });
    return results(url);
  });
  const view = render(<EvaluationLab />);
  await waitForElement(() => view.queryByText(/No saved runs/));
  fireEvent.click(view.getByText("Run simulation"));
  const retry = await waitForElement(() => view.queryByText("Retry request"));
  fireEvent.click(retry);
  await waitUntil(() => launches.length === 2);
  expect(launches[0]).toEqual({ mode: "offline", requestId: expect.any(String) });
  expect(launches[0]).toEqual(launches[1]);
});

test("cancelled gateway snapshots show unavailable reasons and unmeasured answers", async () => {
  const neverDispatch = async (): Promise<never> => {
    throw new Error("No providers in UI tests");
  };
  const interrupted = await evaluateFictionalSuite(
    { id: crypto.randomUUID(), mode: "gateway", signal: AbortSignal.abort() },
    { screen: neverDispatch, review: neverDispatch }
  );
  const summary = summarizeRun(interrupted);
  const { id, mode, status, startedAt } = interrupted;
  const selected = summary.cases.find((c) => c.unavailable)!;
  serve((url) => {
    if (url === `${EVAL_ROUTE}?offset=0`)
      return Response.json({
        entries: [{ id, mode, status, createdAt: startedAt }],
        hasMore: false,
      });
    if (url === `${EVAL_ROUTE}/${id}`) return Response.json(summary);
    if (url === `${EVAL_ROUTE}/${id}/artifacts/${selected.index}`)
      return Response.json({
        id,
        index: selected.index,
        artifact: interrupted.cases[selected.index],
      });
    throw new Error("Unexpected URL");
  });
  const view = render(<EvaluationLab />);
  await waitForElement(() => view.queryByText("Fictional evidence"));
  expect(view.getByText(/This run is cancelled/)).toBeTruthy();
  expect(view.getByText(/Cancelled · .* unavailable reviews/)).toBeTruthy();
  expect(view.getByText("0 confirmed · 0 unconfirmed")).toBeTruthy();
  expect(view.getAllByText("answer · Unmeasured").length).toBeGreaterThan(0);
  expect(view.queryByText("answer · Failed")).toBeNull();
});

test("stopping a wait aborts the request, preserves its key and displays a rate-limit retry time", async () => {
  const launches: string[] = [];
  serve((url, init) => {
    if (url === EVAL_ROUTE) {
      launches.push(JSON.parse(String(init?.body)).requestId);
      if (launches.length === 1)
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new Error("Aborted")))
        );
      return Response.json(
        { error: "Plan usage limit reached" },
        { status: 429, headers: { "Retry-After": "60" } }
      );
    }
    return Response.json({ entries: [], hasMore: false });
  });
  const view = render(<EvaluationLab />);
  await waitForElement(() => view.queryByText(/No saved runs/));
  fireEvent.click(view.getByText("Run simulation"));
  fireEvent.click(await waitForElement(() => view.queryByText("Stop waiting")));
  await waitForElement(() => view.queryByText(/server may still save the run/));
  fireEvent.click(view.getByText("Retry request"));
  await waitForElement(() => view.queryByText(/Plan usage limit reached.*Try after/));
  expect(launches).toHaveLength(2);
  expect(launches[0]).toBe(launches[1]);
});

test("hung history, run and chat requests have finite distinct timeouts and never retry silently", async () => {
  const times: number[] = [];
  const deadline = spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    times.push(ms);
    return AbortSignal.abort(new DOMException("Expired", "TimeoutError"));
  });
  try {
    const fetchMock = serve((_url, init) => {
      init?.signal?.throwIfAborted();
      throw new Error("Missing timeout");
    });
    await expect(requestEvaluation(EVAL_ROUTE)).rejects.toThrow("Request timed out");
    await expect(requestEvaluation(EVAL_ROUTE, { requestId: crypto.randomUUID() })).rejects.toThrow(
      "Check history before retrying"
    );
    await expect(
      requestEvaluation(`${EVAL_ROUTE}/${current.id}/chat`, { question: "Why?" })
    ).rejects.toThrow("Request timed out");
    expect(times).toEqual([30_000, 165_000, 50_000]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally {
    deadline.mockRestore();
  }
});
