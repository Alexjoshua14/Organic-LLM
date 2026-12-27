import { afterEach, expect, jest, spyOn, test } from "bun:test";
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

afterEach(() => {
  cleanup();
  jest.useRealTimers();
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
    expect(requests).toEqual([{ ids: [ticket.id] }]);
    expect(result.current.latestByUrl.get(ticket.url)).toEqual(moved);
    expect(onTrackedStatusChange).toHaveBeenCalledWith(ticket, moved);

    rerender({ tickets: hidden });
    await act(async () => {
      jest.advanceTimersByTime(ERGON_TRACKING_POLL_MS);
    });
    expect(requests).toEqual([{ ids: [ticket.id] }, { ids: [ticket.id] }]);
    expect(onTrackedStatusChange).toHaveBeenCalledTimes(1);

    act(() => result.current.updateTracking({ action: "stop", url: ticket.url }));
    await act(async () => {
      jest.advanceTimersByTime(ERGON_TRACKING_POLL_MS);
    });
    expect(requests).toHaveLength(2);
  } finally {
    fetchSpy.mockRestore();
  }
});
