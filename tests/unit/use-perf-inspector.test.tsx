import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

import { usePerfInspector } from "@/hooks/use-perf-inspector";
import {
  canInspectPerf,
  isPerfReportingAllowed,
  setPerfConsentOn,
  setPerfEnabled,
  setPerfSessionAllowed,
} from "@/lib/perf/enabled";
import { clearPerfTraces, startJourney, complete } from "@/lib/perf/trace-store";

function Probe({ requested = true, session = "a" }: { requested?: boolean; session?: string }) {
  return usePerfInspector(requested, session) ? <span>HUD</span> : null;
}
const mockAccess = (status: number) =>
  spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));

beforeEach(() => {
  sessionStorage.clear();
  clearPerfTraces();
  setPerfConsentOn(false);
  setPerfSessionAllowed(true);
  setPerfEnabled(true);
});
afterEach(() => {
  cleanup();
  setPerfSessionAllowed(false);
  setPerfConsentOn(false);
  sessionStorage.clear();
  clearPerfTraces();
});

test("ordinary visits make no admin request", () => {
  const fetch = mockAccess(204);
  try {
    const view = render(<Probe requested={false} />);
    expect(view.queryByText("HUD")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});

test("a local flag cannot display or persist traces on denial, including an unexpected success page", async () => {
  for (const status of [403, 200, 503]) {
    setPerfEnabled(true);
    const fetch = mockAccess(status);
    try {
      startJourney("load", "document:/");
      complete("home:composer-ready");
      expect(sessionStorage.getItem("ol:perf-traces")).toBeNull();
      const view = render(<Probe />);
      await waitFor(() => expect(sessionStorage.getItem("ol:perf")).toBeNull());
      expect(view.queryByText("HUD")).toBeNull();
      expect(canInspectPerf()).toBe(false);
      expect(isPerfReportingAllowed()).toBe(false);
      view.unmount();
    } finally {
      fetch.mockRestore();
    }
  }
});

test("an approved session can inspect locally without sharing but a different session must reauthorize", async () => {
  const fetch = mockAccess(204);
  try {
    const view = render(<Probe />);
    await view.findByText("HUD");
    expect(fetch).toHaveBeenCalledWith(
      "/api/admin/performance",
      expect.objectContaining({ method: "HEAD", cache: "no-store" })
    );
    expect(canInspectPerf()).toBe(true);
    expect(isPerfReportingAllowed()).toBe(false);
    startJourney("load", "document:/");
    complete("home:composer-ready");
    expect(sessionStorage.getItem("ol:perf-traces")).toContain("home:composer-ready");
    fetch.mockResolvedValue(new Response(null, { status: 403 }));
    view.rerender(<Probe session="b" />);
    expect(view.queryByText("HUD")).toBeNull();
    await waitFor(() => expect(sessionStorage.getItem("ol:perf-traces")).toBeNull());
    expect(canInspectPerf()).toBe(false);
  } finally {
    fetch.mockRestore();
  }
});

test("a late approval cannot resurrect a signed-out session", async () => {
  let resolve!: (r: Response) => void;
  const response = new Promise<Response>((r) => {
    resolve = r;
  });
  const fetch = spyOn(globalThis, "fetch").mockReturnValue(response);
  try {
    const view = render(<Probe />);
    view.rerender(<Probe requested={false} />);
    await act(async () => {
      resolve(new Response(null, { status: 204 }));
      await response;
    });
    expect(view.queryByText("HUD")).toBeNull();
    expect(canInspectPerf()).toBe(false);
  } finally {
    fetch.mockRestore();
  }
});
