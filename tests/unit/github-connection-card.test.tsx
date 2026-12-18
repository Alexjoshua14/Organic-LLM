import { afterEach, expect, test } from "bun:test";
import { StrictMode, type ReactElement, type ReactNode } from "react";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";

import { GithubConnection, type GithubStatus } from "@/components/settings/connectors/GithubConnection";
import { render as baseRender } from "../helpers/render";

function render(ui: ReactElement) {
  const cache = new Map();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SWRConfig value={{ provider: () => cache, onErrorRetry: () => {} }}>{children}</SWRConfig>
  );

  return baseRender(ui, { wrapper });
}

afterEach(() => cleanup());

const account = (overrides: Partial<GithubStatus["accounts"][number]> = {}) => ({
  installationId: 11,
  login: "octo-user",
  type: "User" as const,
  status: "active" as const,
  repoSelection: "selected" as const,
  repoCount: 3,
  since: "2026-12-04T00:00:00.000Z",
  manageUrl: "https://github.com/settings/installations/11",
  ...overrides,
});

const status = (overrides: Partial<GithubStatus> = {}): GithubStatus => ({
  state: "connected",
  login: "octo-user",
  legacy: false,
  pendingOrgRequest: false,
  accounts: [account()],
  ...overrides,
});

function fetchWith(answers: Record<string, () => unknown>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(answers).find((path) => url.includes(path));

    return new Response(JSON.stringify(key ? answers[key]() : {}), {
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;

  return { calls, fetchImpl };
}

test("disconnected: one Connect GitHub button that starts sign-in, and no token field", async () => {
  const { fetchImpl } = fetchWith({ "/status": () => ({ ok: true, status: status({ state: "disconnected", login: null, accounts: [] }) }) });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  const connect = await view.findByRole("link", { name: "Connect GitHub" });

  expect(connect.getAttribute("href")).toBe("/api/profile/connectors/github/connect");
  expect(view.getByText("Not connected")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
  expect(view.container.querySelector("input[type=password], textarea")).toBeNull();
});

test("connected: account and repo count on one line, Manage repos opens the installation", async () => {
  const { fetchImpl, calls } = fetchWith({ "/status": () => ({ ok: true, status: status() }) });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  expect(await view.findByText("@octo-user · 3 repos")).toBeTruthy();
  expect(view.getByRole("link", { name: /Manage repos/ }).getAttribute("href")).toBe(
    "https://github.com/settings/installations/11"
  );
  expect(calls.filter((call) => call.url.includes("/status"))).toHaveLength(1);
});

test("organizations: one row each, waiting for approval, Add organization and Disconnect all", async () => {
  const { fetchImpl, calls } = fetchWith({
    "/status": () => ({
      ok: true,
      status: status({
        pendingOrgRequest: true,
        accounts: [
          account(),
          account({
            installationId: 22,
            login: "Example-Org",
            type: "Organization",
            repoCount: 1,
            manageUrl: "https://github.com/organizations/Example-Org/settings/installations/22",
          }),
        ],
      }),
    }),
    "/disconnect": () => ({ ok: true, revoked: false, status: status() }),
  });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  expect(await view.findByText("@octo-user · +1 org · 4 repos")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
  expect(view.getByText("@Example-Org")).toBeTruthy();
  expect(view.getByText("Waiting for approval")).toBeTruthy();
  expect(view.getByRole("link", { name: /Add organization/ }).getAttribute("href")).toBe(
    "/api/profile/connectors/github/connect?intent=add-org"
  );
  expect(view.getByRole("link", { name: "Change repos for @Example-Org on GitHub" }).getAttribute("href")).toBe(
    "https://github.com/organizations/Example-Org/settings/installations/22"
  );
  expect(view.getByRole("button", { name: /Disconnect all/ })).toBeTruthy();

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Disconnect @Example-Org" }));
  });
  const post = calls.find((call) => call.url.includes("/disconnect"));

  expect(post?.init?.method).toBe("POST");
  expect(JSON.parse(String(post?.init?.body))).toEqual({ installationId: 22 });
  await waitFor(() => expect(view.getByText(/stays installed on GitHub/)).toBeTruthy());
});

test("a legacy token connection asks to reconnect", async () => {
  const { fetchImpl } = fetchWith({
    "/status": () => ({ ok: true, status: status({ state: "reconnect", login: "reader", legacy: true, accounts: [] }) }),
  });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  expect(await view.findByText("@reader · Reconnect needed")).toBeTruthy();
  expect(view.getByRole("link", { name: "Reconnect" }).getAttribute("href")).toBe(
    "/api/profile/connectors/github/connect"
  );
  fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
  expect(view.getByText(/Token connections are retired/)).toBeTruthy();
});

function returnFromGithub(result: string) {
  window.history.replaceState(null, "", `/settings?tab=connectors&github=${result}`);
}

test("a ?github= result survives mount and Strict Mode, and the query is dropped", async () => {
  for (const [result, text] of [
    ["connected", "GitHub connected."],
    ["error", "Couldn’t connect GitHub. Try again."],
    ["denied", "Cancelled on GitHub. Nothing changed."],
  ]) {
    returnFromGithub(result);
    const { fetchImpl } = fetchWith({ "/status": () => ({ ok: true, status: status() }) });
    const view = render(
      <StrictMode>
        <GithubConnection accountId="a" fetchImpl={fetchImpl} />
      </StrictMode>
    );

    expect(await view.findByText(text)).toBeTruthy();
    await view.findByText("@octo-user · 3 repos");
    expect(view.getByText(text)).toBeTruthy();
    expect(window.location.search).toBe("?tab=connectors");
    cleanup();
  }
});

test("the result stays while sign-in resolves, and clears on a real account switch", async () => {
  returnFromGithub("connected");
  const { fetchImpl } = fetchWith({ "/status": () => ({ ok: true, status: status() }) });
  const view = render(<GithubConnection accountId={null} fetchImpl={fetchImpl} />);

  expect(await view.findByText("GitHub connected.")).toBeTruthy();
  view.rerender(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);
  expect(view.getByText("GitHub connected.")).toBeTruthy();
  view.rerender(<GithubConnection accountId="b" fetchImpl={fetchImpl} />);
  await waitFor(() => expect(view.queryByText("GitHub connected.")).toBeNull());
});

test("a failed check never implies a disconnected account", async () => {
  const { fetchImpl } = fetchWith({ "/status": () => ({ ok: false, code: "unavailable" }) });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} profileHandle="octo-user" />);

  expect(await view.findByText("@octo-user · Status unknown")).toBeTruthy();
  expect(view.queryByRole("link", { name: "Connect GitHub" })).toBeNull();
});
