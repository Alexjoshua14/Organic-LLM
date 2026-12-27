import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import { useErgonTicketTracking } from "@/components/jev-stage/use-ergon-ticket-tracking";
import { ERGON_TRACKING_POLL_MS } from "@/lib/jev-stage/ergon-tracking";

const ticket = {
  id: "DEMO-42",
  title: "Verify the release candidate",
  status: "Open",
  url: "https://ergon.example.com/issue/DEMO-42",
};
const displayed = [ticket];
const hidden: typeof displayed = [];
const moved = { ...ticket, status: "In Review" };

// Reads pause in a hidden or offline tab; other test files may leave the page in either state.
const pageState = [
  [document, "hidden", false],
  [navigator, "onLine", true],
] as const;
const originals = pageState.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));

beforeEach(() => {
  for (const [target, key, value] of pageState)
    Object.defineProperty(target, key, { configurable: true, value });
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
  pageState.forEach(([target, key], index) => {
    const original = originals[index];

    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  });
});

test("one status read serves a displayed ticket and its explicit watch", async () => {
  jest.useFakeTimers();
  const requests: unknown[] = [];
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));

    return Response.json({ tickets: [moved] });
  });
  const onTrackedStatusChange = jest.fn();

  try {
    const { result, rerender } = renderHook(
      ({ tickets }) => useErgonTicketTracking({ displayedTickets: tickets, onTrackedStatusChange }),
      { initialProps: { tickets: displayed } }
    );
    act(() => result.current.updateTracking({ action: "track", ticket }));

    await act(async () => {
      jest.advanceTimersByTime(ERGON_TRACKING_POLL_MS);
    });
    // The visible ticket is read at once, and the watch joins that same read.
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request).toEqual({ ids: [ticket.id], queries: [] });
    expect(result.current.latestByUrl.get(ticket.url)).toMatchObject(moved);
    expect(onTrackedStatusChange).toHaveBeenCalledWith(
      ticket,
      expect.objectContaining(moved)
    );

    const whileVisible = requests.length;

    rerender({ tickets: hidden });
    await act(async () => {
      jest.advanceTimersByTime(ERGON_TRACKING_POLL_MS);
    });
    // Off screen, the explicit watch keeps reading on its own, once per interval.
    expect(requests).toHaveLength(whileVisible + 1);
    expect(onTrackedStatusChange).toHaveBeenCalledTimes(1);

    act(() => result.current.updateTracking({ action: "stop", url: ticket.url }));
    await act(async () => {
      jest.advanceTimersByTime(ERGON_TRACKING_POLL_MS);
    });
    expect(requests).toHaveLength(whileVisible + 1);
  } finally {
    fetchSpy.mockRestore();
  }
});
