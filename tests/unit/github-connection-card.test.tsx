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

  expect(await view.findByRole("button", { name: "Connect GitHub" })).toBeTruthy();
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
    "/disconnect": () => ({ ok: true, revocation: "none", status: status() }),
  });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  expect(await view.findByText("@octo-user · +1 org · 4 repos")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
  expect(view.getByText("@Example-Org")).toBeTruthy();
  expect(view.getByText("Waiting for approval")).toBeTruthy();
  expect(view.getByRole("button", { name: /Add organization/ })).toBeTruthy();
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
  expect(view.getByRole("button", { name: "Reconnect" })).toBeTruthy();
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

test("the result stays while the account resolves, and clears on a real account switch", async () => {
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
  expect(view.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
});

const org = (overrides: Partial<GithubStatus["accounts"][number]> = {}) =>
  account({
    installationId: 22,
    login: "Example-Org",
    type: "Organization",
    manageUrl: "https://github.com/organizations/Example-Org/settings/installations/22",
    ...overrides,
  });
const bodyOf = (calls: { url: string; init?: RequestInit }[], path: string) =>
  JSON.parse(String(calls.find((call) => call.url.endsWith(path))?.init?.body));

test("Connect posts, opens only a GitHub address, and says where code goes first", async () => {
  for (const [url, leaves] of [
    ["https://github.com/login/oauth/authorize?state=x", true],
    ["https://evil.example/login", false],
  ] as const) {
    const { fetchImpl, calls } = fetchWith({
      "/status": () => ({ ok: true, status: status({ state: "disconnected", login: null, accounts: [] }) }),
      "/connect": () => ({ ok: true, url }),
    });
    const left: string[] = [];
    const view = render(
      <GithubConnection accountId="a" fetchImpl={fetchImpl} navigate={(to) => void left.push(to)} />
    );
    const button = await view.findByRole("button", { name: "Connect GitHub" });

    expect(view.getByText(/including private code, goes to the AI models/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(bodyOf(calls, "/connect")).toEqual({ intent: "connect" });
    expect(left).toEqual(leaves ? [url] : []);
    if (leaves) expect(view.getByRole("button", { name: "Opening GitHub…" })).toBeTruthy();
    else expect(view.getByText("Couldn’t connect GitHub. Try again.")).toBeTruthy();
    cleanup();
  }
});

test("a disconnected account keeps its row and reconnects by itself, without leaving", async () => {
  const { fetchImpl, calls } = fetchWith({
    "/status": () => ({ ok: true, status: status({ accounts: [account(), org({ status: "unlinked" })] }) }),
    "/connect": () => ({ ok: true, status: status({ accounts: [account(), org()] }) }),
  });
  const left: string[] = [];
  const view = render(
    <GithubConnection accountId="a" fetchImpl={fetchImpl} navigate={(to) => void left.push(to)} />
  );

  expect(await view.findByText("@octo-user · 3 repos")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
  expect(view.getByText("Disconnected in Organic")).toBeTruthy();
  expect(view.queryByRole("link", { name: "Change repos for @Example-Org on GitHub" })).toBeNull();
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Reconnect @Example-Org" }));
  });
  expect(bodyOf(calls, "/connect")).toEqual({ intent: "relink", installationId: 22 });
  expect(await view.findByRole("button", { name: "Disconnect @Example-Org" })).toBeTruthy();
  expect(view.getByText("Reconnected.")).toBeTruthy();
  expect(left).toEqual([]);
});

test("Disconnect all says what GitHub confirmed, and no more", async () => {
  for (const [revocation, text] of [
    ["revoked", /revoked on GitHub/],
    ["shared", /another Organic account uses the same GitHub account/],
    ["unconfirmed", /GitHub didn’t confirm it/],
    ["something-new", /GitHub didn’t confirm it/],
  ] as const) {
    const { fetchImpl } = fetchWith({
      "/status": () => ({ ok: true, status: status() }),
      "/disconnect": () => ({
        ok: true,
        revocation,
        status: status({ state: "disconnected", login: null, accounts: [] }),
      }),
    });
    const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

    await view.findByText("@octo-user · 3 repos");
    fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Disconnect GitHub" }));
    });
    const message = await view.findByRole("status");

    expect(message.textContent).toMatch(text);
    if (revocation !== "revoked") expect(message.textContent).not.toMatch(/and revoked/);
    if (revocation === "unconfirmed") {
      expect(view.getByRole("link", { name: "authorized apps" }).getAttribute("href")).toBe(
        "https://github.com/settings/apps/authorizations"
      );
    }
    cleanup();
  }
});

test("with every account disconnected, the card offers their Reconnect, not a new install", async () => {
  const { fetchImpl } = fetchWith({
    "/status": () => ({ ok: true, status: status({ accounts: [org({ status: "unlinked" })] }) }),
  });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  expect(await view.findByText("@octo-user · No repos yet")).toBeTruthy();
  expect(view.queryByRole("button", { name: "Choose repos" })).toBeNull();
});

test("a deployment without the App still lets a leftover connection be deleted", async () => {
  for (const login of ["reader", null]) {
    const { fetchImpl } = fetchWith({
      "/status": () => ({
        ok: true,
        status: status({ state: "unconfigured", login, legacy: Boolean(login), accounts: [] }),
      }),
    });
    const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

    await view.findByText("Not available here");
    fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
    expect(Boolean(view.queryByRole("button", { name: "Disconnect GitHub" }))).toBe(Boolean(login));
    cleanup();
  }
});

test("people sharing a browser tab never see each other's status, even before the account is known", async () => {
  const cache = new Map();
  const show = (accountId: string | null, login: string) => {
    const { fetchImpl, calls } = fetchWith({ "/status": () => ({ ok: true, status: status({ login }) }) });
    const view = baseRender(
      <SWRConfig value={{ provider: () => cache }}>
        <GithubConnection accountId={accountId} fetchImpl={fetchImpl} />
      </SWRConfig>
    );

    return { view, calls };
  };
  const unknown = show(null, "alice-gh");

  await act(async () => {});
  expect(unknown.calls).toEqual([]);
  cleanup();
  const alice = show("alice", "alice-gh");

  await alice.view.findByText(/@alice-gh/);
  cleanup();
  for (const id of [null, "bob"]) {
    const next = show(id, "bob-gh");

    expect(next.view.queryByText(/alice-gh/)).toBeNull();
    if (id) await next.view.findByText(/@bob-gh/);
    cleanup();
  }
});

test("an account that can't be counted is never shown as zero, or left out of a total", async () => {
  for (const [accounts, text] of [
    [[account({ repoCount: null })], "@octo-user · Repos chosen"],
    [[account({ repoCount: 12 }), account({ installationId: 12, repoCount: null })], "@octo-user · Repos chosen"],
    [[account({ repoCount: null, repoSelection: "all" })], "@octo-user · All repos"],
  ] as const) {
    const { fetchImpl } = fetchWith({ "/status": () => ({ ok: true, status: status({ accounts: [...accounts] }) }) });
    const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

    expect(await view.findByText(text)).toBeTruthy();
    cleanup();
  }
});

test("a suspended installation says so and links to it, instead of offering to choose repos", async () => {
  const { fetchImpl } = fetchWith({
    "/status": () => ({ ok: true, status: status({ accounts: [account({ status: "suspended" })] }) }),
  });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  expect(await view.findByText("@octo-user · Suspended on GitHub")).toBeTruthy();
  expect(view.getByRole("link", { name: "Manage on GitHub" }).getAttribute("href")).toBe(
    "https://github.com/settings/installations/11"
  );
  expect(view.queryByRole("button", { name: "Choose repos" })).toBeNull();
});

test("when a row turns out to be out of date, the card explains and checks again", async () => {
  const stale = [account(), account({ installationId: 22, login: "Example-Org", status: "unlinked" })];
  let accounts = stale;
  const { fetchImpl, calls } = fetchWith({
    "/status": () => ({ ok: true, status: status({ accounts }) }),
    "/disconnect": () => ({ ok: false, code: "not_found" }),
    "github/connect": () => ({ ok: false, code: "reconnect" }),
  });
  const view = render(<GithubConnection accountId="a" fetchImpl={fetchImpl} />);

  await view.findByText("@octo-user · 3 repos");
  fireEvent.click(view.getByRole("button", { name: "Show GitHub details" }));
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Reconnect @Example-Org" }));
  });
  expect(view.getByRole("alert").textContent).toContain("sign in again");
  accounts = [account({ installationId: 12 })];
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Disconnect @octo-user" }));
  });
  expect(view.getByText(/no longer connected here/)).toBeTruthy();
  await waitFor(() => expect(view.queryByText("@Example-Org")).toBeNull());
  expect(calls.filter((call) => call.url.includes("/status"))).toHaveLength(3);
});
