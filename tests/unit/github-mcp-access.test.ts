import { describe, expect, test } from "bun:test";

import { githubConnectionHandler } from "@/lib/api/github-connection-handler";
import {
  openGithubConnection,
  sealGithubConnection,
} from "@/lib/connectors/github-connection-store";
import { githubMainChatAccess } from "@/lib/github/access";
import { githubConnectionInput, type GithubConnection } from "@/lib/github/connection";
import { createGithubMcpReadClient, verifyGithubConnection } from "@/lib/github/mcp-read-client";
import { loadGithubReadSettings } from "@/lib/github/policy";
import { createGithubReadTools } from "@/lib/llm/github-tools";

const alice = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const bob = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const input = { token: "github_pat_" + "x".repeat(46), repos: ["acme/book"] };
const account = { ...input, login: "reader", verifiedAt: "2026-10-01T00:00:00.000Z" };
const origin = "https://app.example.test";
const request = (method = "GET", data?: unknown, headers: Record<string, string> = {}) =>
  new Request(origin + "/api/profile/connectors/github/mcp", {
    method,
    headers: { origin, "Content-Type": "application/json", ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });

function harness() {
  const records = new Map<string, GithubConnection>();
  const opts = {
    owner: alice,
    verified: true,
    limit: true,
    calls: 0,
    handle: githubConnectionHandler({
      actor: async () =>
        opts.owner
          ? { actor: { sbUserId: opts.owner, clerkUserId: "clerk" }, error: null }
          : { actor: null, error: new Response(null, { status: 401 }) },
      limit: async () => ({ success: opts.limit }),
      verify: async () => {
        opts.calls++;
        if (!opts.verified) throw new Error(input.token);
        return account;
      },
      store: {
        async get(owner) {
          return records.get(owner) ?? null;
        },
        async save(owner, value) {
          records.set(owner, value);
          return value;
        },
        async remove(owner) {
          records.delete(owner);
        },
      },
    }),
  };
  return opts;
}

describe("GitHub account connection", () => {
  test("masked receipt, owner-scoped reads, failed replacement and disconnect", async () => {
    const h = harness();
    const res = await h.handle(request("POST", input));
    expect(res.headers.get("cache-control")).toContain("no-store");
    const masked = {
      ok: true,
      connection: { login: account.login, repos: input.repos, verifiedAt: account.verifiedAt },
    };
    expect(await res.json()).toEqual(masked);
    h.owner = bob;
    expect(await (await h.handle(request())).json()).toEqual({ ok: true, connection: null });
    await h.handle(request("DELETE"));
    h.owner = alice;
    h.verified = false;
    expect(await (await h.handle(request("POST", input))).json()).toEqual({
      ok: false,
      code: "not_verified",
    });
    expect(await (await h.handle(request())).json()).toEqual(masked);
    h.limit = false;
    expect((await h.handle(request("POST", input))).status).toBe(429);
    expect(await (await h.handle(request("DELETE"))).json()).toEqual({
      ok: true,
      connection: null,
    });
    expect(await (await h.handle(request())).json()).toEqual({ ok: true, connection: null });
    h.owner = "";
    expect((await h.handle(request())).status).toBe(401);
  });

  test("rejects cross-origin, overrides, oversized bodies and non-fine-grained credentials before verification", async () => {
    const h = harness();
    expect((await h.handle(request("POST", input, { origin: "https://other.test" }))).status).toBe(
      403
    );
    expect(
      (await h.handle(request("DELETE", undefined, { "sec-fetch-site": "cross-site" }))).status
    ).toBe(403);
    for (const bad of [
      { ...input, owner: bob },
      { ...input, url: origin },
      { ...input, token: "ghp_" + "x".repeat(40) },
      { ...input, token: "x".repeat(5000) },
      ...[[], ["*"], ["a/.."], ["a/%2f"], ["a//b"], Array(11).fill("a/b")].map((repos) => ({
        ...input,
        repos,
      })),
    ]) {
      expect((await h.handle(request("POST", bad))).status).toBe(400);
    }
    expect(h.calls).toBe(0);
    expect(githubConnectionInput.parse({ ...input, repos: [" ACME/Book ", "acme/book"] })).toEqual(
      input
    );
  });

  test("credentials and repository names are encrypted and bound to the owner", () => {
    const original = process.env.ORGANIC_LLM_ROOT_SECRET;
    try {
      process.env.ORGANIC_LLM_ROOT_SECRET = "test-root-secret";
      const sealed = sealGithubConnection(alice, account);
      expect(sealed).toStartWith("enc:");
      expect(sealed).not.toContain(input.token);
      expect(sealed).not.toContain("acme");
      expect(openGithubConnection(alice, sealed)).toEqual(account);
      expect(() => openGithubConnection(bob, sealed)).toThrow();
      expect(() => openGithubConnection(alice, "plain:" + JSON.stringify(account))).toThrow();
      expect(() =>
        sealGithubConnection(alice, account, () => {
          throw new Error("No encryption");
        })
      ).toThrow();
    } finally {
      if (original === undefined) delete process.env.ORGANIC_LLM_ROOT_SECRET;
      else process.env.ORGANIC_LLM_ROOT_SECRET = original;
    }
  });

  test("main chat keeps the admin gate and uses the verified identity", async () => {
    const deps = {
      loadConnection: async () => account,
      isAdmin: async () => true,
      loadSettings: () => loadGithubReadSettings({} as NodeJS.ProcessEnv),
    };
    expect(await githubMainChatAccess(alice, deps)).toEqual({
      username: "reader",
      repos: account.repos,
    });
    expect(await githubMainChatAccess(alice, { ...deps, isAdmin: async () => false })).toBeNull();
  });
});

function githubMock(
  options: {
    bad?: boolean;
    echo?: boolean;
    link?: boolean;
    repoStatus?: number;
    toolStatus?: number;
    inbound?: number;
  } = {}
) {
  const calls: string[] = [];
  const destinations: string[] = [];
  const requests: RequestInit[] = [];
  const transport = (async (url: URL | RequestInfo, init?: RequestInit) => {
    destinations.push(String(url));
    requests.push(init ?? {});
    const prefix = "https://api.github.com/repos/";
    if (String(url).startsWith(prefix)) {
      if (options.repoStatus)
        return Response.json({ message: input.token }, { status: options.repoStatus });
      return Response.json({
        full_name: String(url).slice(prefix.length),
        pushed_at: "2026-09-01",
      });
    }
    if (init?.method === "GET") return new Response(null, { status: options.inbound ?? 405 });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    const frame = JSON.parse(String(init?.body));
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: frame.id, result });
    if (frame.method === "initialize") {
      return reply({
        protocolVersion: frame.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "synthetic", version: "1" },
      });
    }
    if (frame.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (frame.method !== "tools/call") return new Response(null, { status: 400 });
    const { name, arguments: args } = frame.params;
    calls.push(name);
    if (options.toolStatus) return new Response(null, { status: options.toolStatus });
    if (options.link && name === "get_file_contents")
      return reply({
        content: [
          { type: "resource_link", name: "large", uri: "https://not-followed.invalid/large" },
        ],
      });
    if (options.bad && name === "list_pull_requests")
      return reply({ isError: true, content: [{ type: "text", text: input.token }] });
    if (options.echo)
      return reply({
        content: [{ type: "text", text: JSON.stringify({ login: "reader", secret: input.token }) }],
      });
    if (name === "get_file_contents" && args.path) {
      return reply({
        content: [{ type: "resource", resource: { uri: "repo://example/path", text: "hello" } }],
      });
    }
    const payload =
      name === "get_me"
        ? { login: "reader" }
        : name === "get_file_contents"
          ? [{ type: "file", path: "README.md", size: 5 }]
          : name === "list_commits"
            ? [{ sha: "abc", commit: { message: "Fix a typo", author: { name: "A" } } }]
            : name === "pull_request_read"
              ? { number: 7, title: "New chapter", head: { sha: "deadbeef" } }
              : [];
    return reply({ content: [{ type: "text", text: JSON.stringify(payload) }] });
  }) as typeof fetch;
  return { calls, transport, destinations, requests };
}

describe("GitHub read-only MCP with the installed SDK", () => {
  test("verifies the selected repository, reads files and PRs, never follows remote resource links", async () => {
    const mock = githubMock();
    const verified = await verifyGithubConnection(input, mock.transport);
    expect(verified.login).toBe("reader");
    expect(mock.calls).toEqual(["get_me", "list_pull_requests", "list_commits"]);
    const client = createGithubMcpReadClient(verified, mock.transport);
    expect(await client.rootEntries("acme", "book", "main")).toHaveLength(1);
    expect(await client.contents("Acme", "book", "README.md", "main")).toMatchObject({
      kind: "file",
      text: "hello",
    });
    expect(await client.pull("acme", "book", 7)).toMatchObject({ headSha: "deadbeef", number: 7 });
    expect(await client.commits("acme", "book", undefined, 5)).toMatchObject([
      { subject: "Fix a typo" },
    ]);
    await expect(client.pulls("acme", "other", "open", 1)).rejects.toThrow();
    expect(() => client.reviews("acme", "other", 7)).toThrow();
    for (const [i, url] of mock.destinations.entries()) {
      expect([
        "https://api.github.com/repos/acme/book",
        "https://api.githubcopilot.com/mcp/readonly",
      ]).toContain(url);
      const req = mock.requests[i];
      expect(req.redirect).toBe("error");
      expect(req.cache).toBe("no-store");
      const headers = new Headers(req.headers);
      expect(headers.get("authorization")).toBe("Bearer " + input.token);
      if (url.includes("/mcp/")) {
        expect(headers.get("x-mcp-readonly")).toBe("true");
        expect(headers.get("x-mcp-tools")).toBe(
          "get_me,list_commits,list_pull_requests,pull_request_read,get_file_contents"
        );
      }
    }
  });
  test("an optional inbound stream never masks the status of the read", async () => {
    for (const repoStatus of [403, 404, 429]) {
      const mock = githubMock({ repoStatus });
      const failure = await verifyGithubConnection(input, mock.transport).catch((e) => e);
      expect(failure.status).toBe(repoStatus);
      expect(failure.message).not.toContain(input.token);
    }
    const mock = githubMock({ bad: true, inbound: 404 });
    await expect(verifyGithubConnection(input, mock.transport)).rejects.toMatchObject({
      status: 502,
    });
    const denied = githubMock({ toolStatus: 403 });
    await expect(verifyGithubConnection(input, denied.transport)).rejects.toMatchObject({
      status: 403,
    });
  });

  test("checking ten selected repositories completes every read within the per-call budget", async () => {
    const mock = githubMock();
    const repos = Array.from({ length: 10 }, (_, i) => "acme/book" + i);
    expect((await verifyGithubConnection({ ...input, repos }, mock.transport)).repos).toEqual(
      repos
    );
    expect(mock.calls.filter((name) => name === "list_commits")).toHaveLength(10);
    expect(mock.calls.filter((name) => name === "list_pull_requests")).toHaveLength(10);
  });

  test("a resource link alone is a file error and no secondary fetch is attempted", async () => {
    const mock = githubMock({ link: true });
    const client = createGithubMcpReadClient(account, mock.transport);
    await expect(client.contents("acme", "book", "README.md", "main")).rejects.toMatchObject({
      status: 422,
    });
    expect(mock.destinations.some((url) => url.includes("not-followed"))).toBe(false);
  });

  test("unverified access and echoing responses do not expose the credential", async () => {
    for (const options of [{ bad: true }, { echo: true }]) {
      await expect(verifyGithubConnection(input, githubMock(options).transport)).rejects.toThrow(
        "GitHub MCP read failed"
      );
    }
  });
  test("repository checks use a fresh account read on each tool call including after disconnect", async () => {
    const mock = githubMock();
    let connected = true;
    const tools = createGithubReadTools({
      sbUserId: alice,
      deps: {
        loadSettings: () => loadGithubReadSettings({} as NodeJS.ProcessEnv),
        loadConnection: async (id) => (connected && id === alice ? account : null),
        checkRateLimit: async () => ({ success: true }),
        createMcpClient: (record) => createGithubMcpReadClient(record, mock.transport),
      },
    });
    const run = (repo: string) =>
      tools.github_read_file.execute!(
        { owner: "acme", repo, path: "README.md", fidelity: "raw" },
        { toolCallId: "tc", messages: [] }
      );
    expect(await run("other")).toMatchObject({ ok: false, code: "not_allowlisted" });
    expect(await run("book")).toMatchObject({ ok: true, kind: "github_file" });
    connected = false;
    expect(await run("book")).toMatchObject({ ok: false, code: "not_configured" });
    expect(mock.calls).toEqual(["get_file_contents"]);
  });
});
