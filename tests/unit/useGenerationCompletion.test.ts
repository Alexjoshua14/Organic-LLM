import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import type { RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";
import { SESSION_WORKING_STALE_MS } from "@/lib/sidebar/session-signal-timing";

import { ensureDom } from "../helpers/render";

const SESSION_ID = "550e8400-e29b-41d4-a716-446655440000";
const NODE_ID = "660e8400-e29b-41d4-a716-446655440001";

const completedSession: RabbitHoleSession = {
  sessionId: SESSION_ID,
  rootQuestion: "Q",
  path: [{ nodeId: NODE_ID, label: "L", parentNodeId: null }],
  nodesById: {
    [NODE_ID]: {
      id: NODE_ID,
      rawPrompt: "P",
      userQuestion: "Q",
      keyTakeaways: ["K1", "K2", "K3"],
      articleHtml: "<p>Done</p>",
      sources: [],
      branchSuggestions: [],
      createdAt: new Date().toISOString(),
    },
  },
  activeNodeId: NODE_ID,
  edges: [],
  generatingNodeId: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const mockGetSessionById = mock(async () => ({
  data: completedSession,
  error: null,
}));

const realRabbitholes = {
  ...(await import("@/data/supabase/rabbitholes?generation-completion-test-real")),
};

mock.module("@/data/supabase/rabbitholes", () => ({
  ...realRabbitholes,
  getSessionById: mockGetSessionById,
}));

const { useGenerationCompletion } = await import(
  "@/lib/rabbit-holes/useGenerationCompletion?generation-completion-test"
);

afterAll(() => {
  mock.module("@/data/supabase/rabbitholes", () => realRabbitholes);
});

ensureDom();

beforeEach(() => {
  mockGetSessionById.mockReset();
  mockGetSessionById.mockResolvedValue({
    data: completedSession,
    error: null,
  });
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("useGenerationCompletion", () => {
  test("polls getSessionById at interval and calls onSessionUpdated when session has generatingNodeId null", async () => {
    const onSessionUpdated = mock((session: RabbitHoleSession) => {
      expect(session.generatingNodeId).toBeNull();
    });

    const { unmount: unmountHook } = renderHook(() =>
      useGenerationCompletion(SESSION_ID, NODE_ID, onSessionUpdated)
    );

    expect(mockGetSessionById.mock.calls.length).toBe(0);

    jest.advanceTimersByTime(2500);

    await Promise.resolve();
    await Promise.resolve();

    expect(mockGetSessionById.mock.calls.length).toBe(1);
    expect((mockGetSessionById.mock.calls as unknown as Array<[string]>)[0]?.[0]).toBe(SESSION_ID);
    expect(onSessionUpdated.mock.calls.length).toBe(1);
    expect(onSessionUpdated.mock.calls[0]?.[0]).toBe(completedSession);

    unmountHook();
  });

  test("does not poll when sessionId is null", () => {
    const onSessionUpdated = mock(() => {});

    renderHook(() => useGenerationCompletion(null, NODE_ID, onSessionUpdated));

    jest.advanceTimersByTime(10000);

    expect(mockGetSessionById.mock.calls.length).toBe(0);
    expect(onSessionUpdated.mock.calls.length).toBe(0);
  });

  test("reports a stalled worker and stops polling while the saved marker is still set", async () => {
    const stalledSession = {
      ...completedSession,
      generatingNodeId: NODE_ID,
      nodesById: { [NODE_ID]: { ...completedSession.nodesById[NODE_ID], articleHtml: "" } },
      updatedAt: new Date(Date.now() - SESSION_WORKING_STALE_MS - 1000).toISOString(),
    };
    mockGetSessionById.mockResolvedValue({ data: stalledSession, error: null });
    const onSessionUpdated = mock((_session: RabbitHoleSession) => {});
    const { unmount } = renderHook(() =>
      useGenerationCompletion(SESSION_ID, NODE_ID, onSessionUpdated)
    );

    jest.advanceTimersByTime(2500);
    await Promise.resolve();
    await Promise.resolve();

    expect(onSessionUpdated).toHaveBeenCalledWith(stalledSession);
    jest.advanceTimersByTime(2500);
    expect(mockGetSessionById).toHaveBeenCalledTimes(1);
    unmount();
  });

  test("does not poll when generatingNodeId is null", () => {
    const onSessionUpdated = mock(() => {});

    renderHook(() => useGenerationCompletion(SESSION_ID, null, onSessionUpdated));

    jest.advanceTimersByTime(10000);

    expect(mockGetSessionById.mock.calls.length).toBe(0);
    expect(onSessionUpdated.mock.calls.length).toBe(0);
  });

  test("stops polling and does not call onSessionUpdated after unmount", async () => {
    const onSessionUpdated = mock(() => {});

    const { unmount: unmountHook } = renderHook(() =>
      useGenerationCompletion(SESSION_ID, NODE_ID, onSessionUpdated)
    );

    unmountHook();

    jest.advanceTimersByTime(2500);
    await Promise.resolve();
    await Promise.resolve();

    expect(mockGetSessionById.mock.calls.length).toBe(0);
    expect(onSessionUpdated.mock.calls.length).toBe(0);
  });
});
