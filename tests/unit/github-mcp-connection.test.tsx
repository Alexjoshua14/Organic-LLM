import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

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

async function expandAgentAccess(view: ReturnType<typeof render>) {
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Show GitHub agent access details" }));
  });
  await act(async () => {
    await Promise.resolve();
  });
}

test("stays collapsed without fetching until details open", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(input)}`);

    return mcpResponse({ ok: true, connection: null });
  }) as typeof fetch;

  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await act(async () => {
    await Promise.resolve();
  });

  expect(calls).toEqual([]);
  expect(view.getByText("Show details")).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();
});

test("loads disconnected status after expand without showing an alert", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(input)}`);

    return mcpResponse({ ok: true, connection: null });
  }) as typeof fetch;

  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);

  expect(calls).toEqual(["GET /api/profile/connectors/github/mcp"]);
  expect(view.getByText("No agent token")).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();
});

test("connects with a masked token that never appears in the request URL", async () => {
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  let connected = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : undefined;

    calls.push({ method, url, body });

    if (method === "GET") {
      return mcpResponse({ ok: true, connection: connected ? connection : null });
    }
    if (method === "POST") {
      connected = true;

      return mcpResponse({ ok: true, connection });
    }

    return mcpResponse({ ok: false, code: "unavailable" }, 500);
  }) as typeof fetch;

  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Connect GitHub agent access" }));
  });

  const tokenField = view.getByLabelText(/Fine-grained personal access token/i);

  expect(tokenField).toHaveProperty("type", "password");
  expect(view.getAllByText(/Contents, Pull requests, Checks/).length).toBeGreaterThan(0);
  expect(view.getByRole("link", { name: /GitHub fine-grained tokens/i })).toHaveProperty(
    "href",
    "https://github.com/settings/personal-access-tokens/new"
  );
  expect(view.getByRole("link", { name: /^personal access tokens$/i })).toHaveProperty(
    "href",
    "https://github.com/settings/personal-access-tokens"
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

  const post = calls.find((call) => call.method === "POST");

  expect(post?.url).toBe("/api/profile/connectors/github/mcp");
  expect(post?.url).not.toContain("github_pat");
  expect(post?.body).toContain("github_pat_secret_value");
  expect(post?.body).toContain('"repos":["coalescence-labs/organic-llm","coalescence-labs/ergon"]');
  expect(view.getByText(/Connected · @coalescence-labs/)).toBeTruthy();
  expect(view.queryByLabelText(/Fine-grained personal access token/i)).toBeNull();
  expect(view.getByText("coalescence-labs/organic-llm")).toBeTruthy();
});

test("maps failure codes to safe copy and never echoes the token", async () => {
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return mcpResponse({ ok: true, connection: null });
    }

    return mcpResponse({ ok: false, code: "not_permitted" }, 403);
  }) as typeof fetch;

  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);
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
  const view = render(<GithubMcpConnection accountId="user_a" fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);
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

  await act(async () => {
    await Promise.resolve();
  });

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

  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);

  expect(view.getByText(/Connected · @coalescence-labs/)).toBeTruthy();

  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Disconnect GitHub agent access" }));
  });

  expect(methods).toContain("DELETE");
  expect(view.getByText("No agent token")).toBeTruthy();
  expect(view.getByRole("status").textContent).toContain("Disconnected");
});

test("ignores stale responses after a newer request starts", async () => {
  let releaseSlow: (() => void) | null = null;
  const slow = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  let step = 0;
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";

    if (method === "GET") {
      step += 1;
      if (step === 1) {
        await slow;

        return mcpResponse({
          ok: true,
          connection: {
            login: "stale-user",
            repos: ["stale/repo"],
            verifiedAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }

      return mcpResponse({
        ok: true,
        connection: {
          login: "fresh-user",
          repos: ["fresh/repo"],
          verifiedAt: "2026-12-13T00:00:00.000Z",
        },
      });
    }

    return mcpResponse({ ok: true, connection: null });
  }) as typeof fetch;

  const view = render(<GithubMcpConnection accountId="acct-1" fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);

  view.rerender(<GithubMcpConnection accountId="acct-2" fetchImpl={fetchImpl} />);

  await act(async () => {
    await Promise.resolve();
  });

  releaseSlow?.();

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(view.getByText(/Connected · @fresh-user/)).toBeTruthy();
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

      return mcpResponse({
        ok: true,
        connection: {
          login: "owner",
          repos: posted,
          verifiedAt: "2026-12-13T00:00:00.000Z",
        },
      });
    }

    return mcpResponse({ ok: false, code: "invalid" }, 400);
  }) as typeof fetch;

  const lines = Array.from({ length: 12 }, (_, index) => `owner/repo-${index + 1}`).join("\n");
  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);

  await expandAgentAccess(view);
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

test("status errors never imply a disconnected account", async () => {
  const view = render(
    <GithubMcpConnection
      fetchImpl={(async () => mcpResponse({ ok: false, code: "unavailable" }, 503)) as typeof fetch}
    />
  );
  await expandAgentAccess(view);
  expect(view.getByRole("alert").textContent).toContain("isn’t available");
  expect(view.queryByText("No agent token")).toBeNull();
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
  const view = render(<GithubMcpConnection fetchImpl={fetchImpl} />);
  await expandAgentAccess(view);
  expect(view.queryByRole("button", { name: "Replace GitHub agent access token" })).toBeNull();
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Disconnect GitHub agent access" }));
  });
  expect(methods).toEqual(["GET", "DELETE"]);
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.getByText("No agent token")).toBeTruthy();
  expect(view.getByRole("button", { name: "Connect GitHub agent access" })).toBeTruthy();
});
