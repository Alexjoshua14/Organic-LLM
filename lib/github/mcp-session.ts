import "server-only";

import { createMCPClient, type CallToolResult } from "@ai-sdk/mcp";

import { GITHUB_REMOTE_MCP_URL } from "@/lib/github/mcp-probe";
import { GithubApiError } from "@/lib/github/read-client";

const endpoint = GITHUB_REMOTE_MCP_URL + "readonly";
const toolNames = [
  "get_me",
  "list_commits",
  "list_pull_requests",
  "pull_request_read",
  "get_file_contents",
] as const;
const deadlineMs = 15_000;
const maxResponseBytes = 3 * 1024 * 1024;

type Call = (
  name: (typeof toolNames)[number],
  args: Record<string, unknown>
) => Promise<CallToolResult>;

function bounded(response: Response) {
  if (!response.body) return response;
  let bytes = 0;
  const stream = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxResponseBytes) throw new Error("Response too large");
        controller.enqueue(chunk);
      },
    })
  );

  return new Response(stream, { status: response.status, headers: response.headers });
}

/** An SDK session is scoped to one operation, never cached by conversation or shared across accounts. */
export async function githubMcpSession<T>(
  token: string,
  read: (call: Call) => Promise<T>,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const signal = AbortSignal.timeout(deadlineMs);
  let status = 502;

  try {
    const client = await createMCPClient({
      protocolVersionDiscovery: false,
      initializationOptions: { signal },
      clientName: "organic-llm",
      maxRetries: 0,
      onUncaughtError: () => {}, // Raw upstream errors can include request headers.
      transport: {
        type: "http",
        url: endpoint,
        headers: {
          Authorization: "Bearer " + token,
          "X-MCP-Readonly": "true",
          "X-MCP-Tools": toolNames.join(","),
        },
        fetch: (async (url, init) => {
          if (String(url) !== endpoint) throw new Error("Unexpected destination");
          const response = await fetchImpl(endpoint, {
            ...init,
            redirect: "error",
            cache: "no-store",
            credentials: "omit",
            signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
          });

          if (!response.ok) {
            status = response.status;
            await response.body?.cancel();
            throw new Error("Connection failed");
          }

          return bounded(response);
        }) as typeof fetch,
      },
    });

    try {
      return await read(async (name, args) => {
        if (!toolNames.includes(name)) throw new Error("Unsupported tool");
        const result = await client.callTool({ name, arguments: args, options: { signal } });

        if (result.isError || JSON.stringify(result).includes(token)) {
          throw new Error("Read failed");
        }

        return result;
      });
    } finally {
      await client.close().catch(() => {});
    }
  } catch {
    throw new GithubApiError(
      status,
      "GitHub MCP read failed. Check the connection and repository access in Settings."
    );
  }
}

export function githubMcpValue(result: CallToolResult): unknown {
  const text = (Array.isArray(result.content) ? result.content : []).find(
    (item) => item.type === "text"
  );

  // The server's text payload preserves list shape even when structured output wraps a list.
  if (text?.type === "text") {
    try {
      return JSON.parse(text.text) as unknown;
    } catch {
      /* Try structured output. */
    }
  }

  return result.structuredContent;
}
