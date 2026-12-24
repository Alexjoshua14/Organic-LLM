import { describe, expect, test } from "bun:test";

import { callErgonTool } from "@/lib/llm/ergon-mcp-client";

const TOKEN = "oauth_access_secret_value";
const config = { mcpUrl: "https://ergon.example.com/mcp", token: TOKEN };

describe("callErgonTool", () => {
  test("forwards an approval key only to the MCP tool invocation", async () => {
    const idempotencyKey = crypto.randomUUID();
    const seen: [string, string | null][] = [];
    const result = await callErgonTool({
      config,
      name: "save_issue",
      input: { title: "Synthetic" },
      idempotencyKey,
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const message = JSON.parse(String(init?.body ?? "{}"));
        seen.push([message.method, new Headers(init?.headers).get("Idempotency-Key")]);
        if (message.id === undefined) return new Response(null, { status: 202 });
        return Response.json({
          jsonrpc: "2.0",
          id: message.id,
          result:
            message.method === "initialize"
              ? {
                  protocolVersion: "2025-06-18",
                  capabilities: { tools: {} },
                  serverInfo: { name: "synthetic", version: "1" },
                }
              : { content: [{ type: "text", text: JSON.stringify({ identifier: "EX-1" }) }] },
        });
      }) as unknown as typeof fetch,
    });

    expect(result).toEqual({ identifier: "EX-1" });
    expect(seen.filter(([, key]) => key)).toEqual([["tools/call", idempotencyKey]]);
    expect(seen).toContainEqual(["initialize", null]);
  });

  test("never echoes the user's token when the transport fails", async () => {
    const result = (await callErgonTool({
      config,
      name: "list_projects",
      input: {},
      fetch: (async () => {
        throw new Error(`socket closed; Authorization: Bearer ${TOKEN}; token=${TOKEN}`);
      }) as unknown as typeof fetch,
    })) as { error: string };

    expect(result.error).toContain("Ergon MCP did not respond");
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  test("sends the user's token as a bearer to the MCP endpoint", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];

    await callErgonTool({
      config,
      name: "list_projects",
      input: {},
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push({
          url: String(input),
          auth: new Headers(init?.headers).get("authorization"),
        });
        throw new Error("stop after first request");
      }) as unknown as typeof fetch,
    });

    expect(seen[0]).toMatchObject({ url: config.mcpUrl, auth: `Bearer ${TOKEN}` });
  });
});
