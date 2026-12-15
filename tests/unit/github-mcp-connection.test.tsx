import { afterEach, expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { SWRConfig } from "swr";

import {
  GithubMcpConnection,
  type GithubMcpConnectionRecord,
} from "@/components/settings/connectors/GithubMcpConnection";
import { render } from "../helpers/render";

afterEach(() => {
  cleanup();
});

const connection: GithubMcpConnectionRecord = {
  login: "coalescence-labs",
  repos: ["coalescence-labs/organic-llm", "coalescence-labs/ergon"],
  verifiedAt: "2026-12-13T12:00:00.000Z",
};

function mcpResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/** Each test gets its own status cache, the way a fresh page load would. */
function renderCard(ui: ReactElement, cache = new Map()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SWRConfig value={{ provider: () => cache, onErrorRetry: () => {} }}>{children}</SWRConfig>
  );

  return render(ui, { wrapper });
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function toggleDetails(view: ReturnType<typeof render>) {
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: /(Show|Hide) GitHub details/ }));
  });
  await settle();
}

test("checks once on mount and opening the details never re-checks", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(input)}`);

    return mcpResponse({ ok: true, connection });
  }) as typeof fetch;

  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await settle();

  expect(calls).toEqual(["GET /api/profile/connectors/github/mcp"]);
  expect(view.getByText("@coalescence-labs · 2 repos for agents")).toBeTruthy();

  await toggleDetails(view);
  await toggleDetails(view);
  await toggleDetails(view);

  expect(calls).toHaveLength(1);
  expect(view.getByText("coalescence-labs/organic-llm")).toBeTruthy();
});

test("a remount within the freshness window shows the cached state without a request", async () => {
  const calls: string[] = [];
  const fetchImpl = (async () => {
    calls.push("GET");

    return mcpResponse({ ok: true, connection });
  }) as typeof fetch;
  // The provider stays mounted, like the app's global SWR cache; only the tab closes and reopens.
  const tab = (open: boolean) =>
    open ? <GithubMcpConnection accountId="user_a" fetchImpl={fetchImpl} /> : <span />;
  const view = renderCard(tab(true));

  await settle();
  view.rerender(tab(false));
  await settle();
  view.rerender(tab(true));

  expect(view.getByText("@coalescence-labs · 2 repos for agents")).toBeTruthy();
  expect(view.queryByText("Checking…")).toBeNull();
  await settle();
  expect(calls).toHaveLength(1);
});

test("shows disconnected status without an alert", async () => {
  const fetchImpl = (async () => mcpResponse({ ok: true, connection: null })) as typeof fetch;
  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} profileHandle="octo" />);

  await settle();
  await toggleDetails(view);

  expect(view.getByText("@octo · Agents not connected")).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.getByRole("button", { name: "Connect GitHub agent access" })).toBeTruthy();
  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();
});

test("connects with a masked token that never appears in the request URL", async () => {
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : undefined;

    calls.push({ method, url, body });

    if (method === "GET") return mcpResponse({ ok: true, connection: null });
    if (method === "POST") return mcpResponse({ ok: true, connection });

    return mcpResponse({ ok: false, code: "unavailable" }, 500);
  }) as typeof fetch;

  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await settle();
  await toggleDetails(view);

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Connect GitHub agent access" }));
  });

  const tokenField = view.getByLabelText(/Fine-grained personal access token/i);

  expect(tokenField).toHaveProperty("type", "password");
  expect(view.getByText(/Contents, Pull requests, Checks/)).toBeTruthy();
  expect(view.getByRole("link", { name: /GitHub fine-grained tokens/i })).toHaveProperty(
    "href",
    "https://github.com/settings/personal-access-tokens/new"
  );

  await act(async () => {
    fireEvent.change(tokenField, { target: { value: "github_pat_secret_value" } });
    fireEvent.change(view.getByLabelText(/Repositories/i), {
      target: { value: "coalescence-labs/organic-llm\ncoalescence-labs/ergon\n" },
    });
  });

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Confirm GitHub agent access" }));
  });
  await settle();

  const post = calls.find((call) => call.method === "POST");

  expect(post?.url).toBe("/api/profile/connectors/github/mcp");
  expect(post?.url).not.toContain("github_pat");
  expect(post?.body).toContain("github_pat_secret_value");
  expect(post?.body).toContain('"repos":["coalescence-labs/organic-llm","coalescence-labs/ergon"]');
  expect(view.getByText("@coalescence-labs · 2 repos for agents")).toBeTruthy();
  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();
  expect(view.getByText("coalescence-labs/organic-llm")).toBeTruthy();
  expect(view.getByRole("link", { name: /^personal access tokens$/i })).toHaveProperty(
    "href",
    "https://github.com/settings/personal-access-tokens"
  );
  expect(view.container.textContent).not.toContain("github_pat_secret_value");
});

test("maps failure codes to safe copy and never echoes the token", async () => {
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return mcpResponse({ ok: true, connection: null });
    }

    return mcpResponse({ ok: false, code: "not_permitted" }, 403);
  }) as typeof fetch;

  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await settle();
  await toggleDetails(view);
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Connect GitHub agent access" }));
  });
  await act(async () => {
    fireEvent.change(view.getByLabelText(/Fine-grained personal access token/i), {
      target: { value: "github_pat_should_not_echo" },
    });
    fireEvent.change(view.getByLabelText(/Repositories/i), {
      target: { value: "owner/repo" },
    });
  });
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Confirm GitHub agent access" }));
  });

  expect(view.getByRole("alert").textContent).toContain(
    "This token can’t access one or more of those repositories."
  );
  expect(view.container.textContent).not.toContain("github_pat_should_not_echo");
  expect(view.getByLabelText(/Fine-grained personal access token/i)).toHaveProperty("value", "");
});

test("cancel and account change clear the token field", async () => {
  const fetchImpl = (async () => mcpResponse({ ok: true, connection: null })) as typeof fetch;
  const cache = new Map();
  const view = renderCard(<GithubMcpConnection accountId="user_a" fetchImpl={fetchImpl} />, cache);

  await settle();
  await toggleDetails(view);
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Connect GitHub agent access" }));
  });
  await act(async () => {
    fireEvent.change(view.getByLabelText(/Fine-grained personal access token/i), {
      target: { value: "github_pat_draft" },
    });
  });
  expect(view.getByLabelText(/Fine-grained personal access token/i)).toHaveProperty(
    "value",
    "github_pat_draft"
  );

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Cancel GitHub agent access form" }));
  });
  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Connect GitHub agent access" }));
  });
  await act(async () => {
    fireEvent.change(view.getByLabelText(/Fine-grained personal access token/i), {
      target: { value: "github_pat_other" },
    });
  });

  view.rerender(<GithubMcpConnection accountId="user_b" fetchImpl={fetchImpl} />);
  await settle();

  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();
  expect(view.container.textContent).not.toContain("github_pat_other");
});

test("disconnect clears the connected state", async () => {
  let current: GithubMcpConnectionRecord | null = connection;
  const methods: string[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";

    methods.push(method);
    if (method === "DELETE") {
      current = null;

      return mcpResponse({ ok: true, connection: null });
    }

    return mcpResponse({ ok: true, connection: current });
  }) as typeof fetch;

  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await settle();
  await toggleDetails(view);

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Disconnect GitHub agent access" }));
  });
  await settle();

  expect(methods).toEqual(["GET", "DELETE"]);
  expect(view.getByText("Agents not connected")).toBeTruthy();
  expect(view.getByRole("status").textContent).toContain("Disconnected");
});

test("a slow answer for a previous account never shows for the current one", async () => {
  let releaseSlow: (() => void) | null = null;
  const slow = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  let step = 0;
  const fetchImpl = (async () => {
    step += 1;
    if (step === 1) {
      await slow;

      return mcpResponse({
        ok: true,
        connection: { login: "stale-user", repos: ["stale/repo"], verifiedAt: connection.verifiedAt },
      });
    }

    return mcpResponse({
      ok: true,
      connection: { login: "fresh-user", repos: ["fresh/repo"], verifiedAt: connection.verifiedAt },
    });
  }) as typeof fetch;

  const view = renderCard(<GithubMcpConnection accountId="acct-1" fetchImpl={fetchImpl} />);

  view.rerender(<GithubMcpConnection accountId="acct-2" fetchImpl={fetchImpl} />);
  await settle();

  releaseSlow?.();
  await settle();
  await toggleDetails(view);

  expect(view.getByText("@fresh-user · 1 repo for agents")).toBeTruthy();
  expect(view.queryByText(/stale-user/)).toBeNull();
  expect(view.getByText("fresh/repo")).toBeTruthy();
});

test("explains the ten-repository limit before submitting", async () => {
  let posted: string[] | null = null;
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return mcpResponse({ ok: true, connection: null });
    }
    if (init?.method === "POST" && typeof init.body === "string") {
      posted = (JSON.parse(init.body) as { repos: string[] }).repos;
    }

    return mcpResponse({ ok: false, code: "invalid" }, 400);
  }) as typeof fetch;

  const lines = Array.from({ length: 12 }, (_, index) => `owner/repo-${index + 1}`).join("\n");
  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await settle();
  await toggleDetails(view);
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Connect GitHub agent access" }));
  });
  await act(async () => {
    fireEvent.change(view.getByLabelText(/Fine-grained personal access token/i), {
      target: { value: "github_pat_x" },
    });
    fireEvent.change(view.getByLabelText(/Repositories/i), { target: { value: lines } });
  });
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Confirm GitHub agent access" }));
  });

  expect(posted).toBeNull();
  expect(view.getByRole("alert").textContent).toContain("Choose up to ten");
});

test("a failed status check never implies a disconnected account", async () => {
  const view = renderCard(
    <GithubMcpConnection
      fetchImpl={(async () => mcpResponse({ ok: false, code: "unavailable" }, 503)) as typeof fetch}
    />
  );

  await settle();
  await toggleDetails(view);

  expect(view.getByText("Agent status unknown")).toBeTruthy();
  expect(view.getByText(/isn’t available/)).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.queryByText(/not connected/)).toBeNull();
  expect(view.queryByRole("button", { name: "Connect GitHub agent access" })).toBeNull();
});

test("the owner can remove an unreadable connection without re-entering a credential", async () => {
  const methods: string[] = [];
  const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");

    return init?.method === "DELETE"
      ? mcpResponse({ ok: true, connection: null })
      : mcpResponse({ ok: false, code: "unavailable" }, 503);
  }) as typeof fetch;
  const view = renderCard(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await settle();
  await toggleDetails(view);
  expect(view.queryByRole("button", { name: "Replace GitHub agent access token" })).toBeNull();
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Disconnect GitHub agent access" }));
  });
  await settle();

  expect(methods).toEqual(["GET", "DELETE"]);
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.getByText("Agents not connected")).toBeTruthy();
  expect(view.getByRole("button", { name: "Connect GitHub agent access" })).toBeTruthy();
});
