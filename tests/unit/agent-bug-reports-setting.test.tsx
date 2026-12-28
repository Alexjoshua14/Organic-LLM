import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as clerk from "@clerk/nextjs";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";

import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";
import { resolveOrganicToolVisualIdentity } from "@/components/chat/organic-tool-call-presence";
import {
  AgentBugReportsSetting,
  useAgentBugReports,
} from "@/components/settings/agent-bug-reports";
import * as gateway from "@/hooks/use-gateway-visibility";

let send: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
let visible: boolean;
let userId: string;
let restore: Array<() => void>;

beforeEach(() => {
  visible = true;
  userId = "admin-one";
  send = spyOn(globalThis, "fetch");
  restore = [
    mockModulePreservingReal("@clerk/nextjs", clerk, {
      useAuth: (() => ({ userId, sessionId: userId + "-session" })) as never,
    }),
    mockModulePreservingReal("@/hooks/use-gateway-visibility", gateway, {
      useGatewayVisibility: (() => ({ visible })) as never,
    }),
  ];
});

afterEach(() => {
  cleanup();
  send.mockRestore();
  for (const reset of restore.reverse()) reset();
});

function Lab() {
  const preference = useAgentBugReports();

  return preference ? <AgentBugReportsSetting {...preference} /> : null;
}

function mount() {
  const cache = new Map();
  const content = () => (
    <SWRConfig value={{ provider: () => cache, dedupingInterval: 0, shouldRetryOnError: false }}>
      <Lab />
    </SWRConfig>
  );
  const view = render(content());

  return { ...view, refresh: () => view.rerender(content()) };
}

const label = "Agent bug reports";

test("chat confirms delivery only for a positive receipt", () => {
  const title = (output: unknown) =>
    resolveOrganicToolVisualIdentity("report_organic_bug", {}, output).completedTitle;

  expect(title({ sent: true })).toBe("Bug report sent");
  for (const response of [{ sent: "true" }, { sent: false }, {}, undefined])
    expect(title(response)).toBe("Bug report unconfirmed");
});

test("chat states what happened to a display issue and never assumes delivery", () => {
  const title = (output: unknown) =>
    resolveOrganicToolVisualIdentity("report_display_issue", {}, output).completedTitle;

  expect(title({ status: "sent" })).toBe("Display issue reported");
  expect(title({ status: "already_sent" })).toBe("Display issue already reported");
  expect(title({ status: "not_sent" })).toBe("Display issue not sent");
  for (const response of [{ status: "unconfirmed" }, { status: true }, {}, undefined])
    expect(title(response)).toBe("Display issue report unconfirmed");
});

describe("Preferences → Labs", () => {
  test("shows only the confirmed admin preference and sends just the boolean choice", async () => {
    send.mockImplementation(async (_url, init) =>
      Response.json({
        enabled: init?.body ? JSON.parse(String(init.body)).enabled : false,
        configured: true,
      })
    );
    const view = mount();
    const control = await view.findByRole<HTMLInputElement>("switch", { name: label });

    expect(control.checked).toBe(false);
    expect(view.getByText(/Coalescence Labs’ private Ergon board/)).toBeTruthy();
    expect(view.getByText(/Chat text, files and account details stay out/)).toBeTruthy();
    expect(view.getByText("See an example report")).toBeTruthy();
    expect(view.container.querySelectorAll("input")).toHaveLength(1);
    expect(new Headers(send.mock.calls[0][1]?.headers).get("x-organic-session-id")).toBe(
      "admin-one-session"
    );
    fireEvent.click(control);
    await waitFor(() => expect(control.checked).toBe(true));
    expect(send.mock.calls[1]).toMatchObject([
      "/api/profile/agent-bug-reports",
      {
        method: "PUT",
        headers: { "x-organic-session-id": "admin-one-session" },
        body: '{"enabled":true}',
      },
    ]);
    fireEvent.click(control);
    await waitFor(() => expect(control.checked).toBe(false));
    expect(send.mock.calls[2][1]?.body).toBe('{"enabled":false}');
  });

  test("never retains a previous account's setting for lab guests or regular users", async () => {
    send.mockResolvedValueOnce(Response.json({ enabled: true, configured: true }));
    send.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const view = mount();

    expect((await view.findByRole<HTMLInputElement>("switch", { name: label })).checked).toBe(true);
    userId = "guest";
    view.refresh();
    expect(view.queryByRole("switch")).toBeNull();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(view.queryByRole("switch")).toBeNull();
    visible = false;
    userId = "unprivileged";
    view.refresh();
    expect(view.queryByRole("switch")).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("a failed save never displays success or turns the switch on", async () => {
    send.mockImplementation(async (_url, init) =>
      init?.method === "PUT"
        ? new Response(null, { status: 503 })
        : Response.json({ enabled: false, configured: true })
    );
    const view = mount();
    const control = await view.findByRole<HTMLInputElement>("switch", { name: label });

    fireEvent.click(control);
    await view.findByText(/Couldn’t confirm/);
    expect(control.checked).toBe(false);
    expect(control.disabled).toBe(false);
  });

  test("the owner can still turn reporting off when the deployment is paused", async () => {
    const save = mock(async () => {});
    const setting = (enabled: boolean | null) => (
      <AgentBugReportsSetting enabled={enabled} configured={false} save={save} />
    );
    const view = render(setting(null));
    const control = view.getByRole<HTMLInputElement>("switch", { name: label });

    expect(control.disabled).toBe(true);
    view.rerender(setting(false));
    expect(control.disabled).toBe(true);
    view.rerender(setting(true));
    expect(control.disabled).toBe(false);
    fireEvent.click(control);
    await waitFor(() => expect(save).toHaveBeenCalledWith(false));
  });
});
