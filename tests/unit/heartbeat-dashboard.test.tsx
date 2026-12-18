import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";

import { HeartbeatDashboard } from "@/app/admin/heartbeats/_components/HeartbeatDashboard";
import { HEARTBEAT_PAGE_SIZE, HEARTBEAT_ALL_TIME } from "@/lib/admin/heartbeat-telemetry";
import { heartbeatDashboardFixture } from "../fixtures/heartbeat-dashboard";
import { render } from "../helpers/render";
import { waitForElement, waitUntil } from "../helpers/wait";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  cleanup();
  mock.restore();
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderDashboard() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <HeartbeatDashboard />
    </SWRConfig>
  );
}

test("dashboard requests All time while preserving outcome and paging from full summary", async () => {
  const fetchMock = mock((input: RequestInfo | URL) => {
    const url = String(input);
    const params = new URL(url, "https://organic.test").searchParams;
    const offset = Number(params.get("offset") ?? "0");
    const page =
      offset === 0
        ? heartbeatDashboardFixture.runs.slice(0, 1)
        : heartbeatDashboardFixture.runs.slice(1, 2);

    return Promise.resolve(
      jsonResponse({
        ...heartbeatDashboardFixture,
        runs: page,
        hours: params.get("hours") === "all" ? "all" : Number(params.get("hours")),
        status: params.get("status"),
        offset,
        until: "2026-10-25T12:00:00.000Z",
        summary: { ...heartbeatDashboardFixture.summary, runs: HEARTBEAT_PAGE_SIZE + 1 },
      })
    );
  });
  globalThis.fetch = fetchMock as typeof fetch;

  const view = renderDashboard();
  await waitFor(() => expect(view.getByText("Individual polls")).toBeTruthy());

  const outcome = view.getByRole("button", { name: "Outcome: All outcomes" });
  outcome.focus();
  fireEvent.keyDown(outcome, { key: "ArrowDown" });
  const notable = await waitForElement(() => view.queryByRole("menuitemradio", { name: /Notable/ }));
  notable.focus();
  fireEvent.keyDown(notable, { key: "Enter" });
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("status=notable"))).toBe(true)
  );

  fireEvent.click(view.getByRole("radio", { name: /All time/ }));
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url).includes(`hours=${HEARTBEAT_ALL_TIME}`) &&
          String(url).includes("status=notable")
      )
    ).toBe(true)
  );

  await waitFor(() => expect(view.getByText(`1–1 of ${HEARTBEAT_PAGE_SIZE + 1}`)).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: "Older" }));
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url).includes(`offset=${HEARTBEAT_PAGE_SIZE}`) &&
          String(url).includes(`hours=${HEARTBEAT_ALL_TIME}`) &&
          String(url).includes("status=notable")
      )
    ).toBe(true)
  );
});

test("forbidden responses stay private and never show poll details", async () => {
  globalThis.fetch = mock(() =>
    Promise.resolve(jsonResponse({ error: "Forbidden" }, 403))
  ) as typeof fetch;
  const view = renderDashboard();
  await waitUntil(() => view.queryByRole("alert")?.textContent === "Admin access is required.");
  expect(view.queryByText("Individual polls")).toBeNull();
});
