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
  let postStatus = 502;

  try {
    const client = await createMCPClient({
      protocolVersionDiscovery: false,
      initializationOptions: { signal: AbortSignal.timeout(deadlineMs) },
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
          const signal = AbortSignal.timeout(deadlineMs);
          const response = await fetchImpl(endpoint, {
            ...init,
            redirect: "error",
            cache: "no-store",
            credentials: "omit",
            signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
          });

          // Streamable HTTP permits a 405 on the optional inbound event stream.
          // Neither it nor a best-effort session close can describe the tool POST.
          if (!response.ok && init?.method !== "POST") return response;
          if (!response.ok) {
            postStatus = response.status;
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
        // A ten-repository verification can take many successful round trips.
        // Give each one its own deadline independent of session initialization.
        postStatus = 502;
        const result = await client.callTool({
          name,
          arguments: args,
          options: { signal: AbortSignal.timeout(deadlineMs) },
        });

        if (result.isError || JSON.stringify(result).includes(token)) {
          throw new Error("Read failed");
        }

        return result;
      });
    } finally {
      await client.close().catch(() => {});
    }
  } catch (err) {
    // REST verification has its own status. Never forward the upstream response body.
    throw new GithubApiError(
      err instanceof GithubApiError ? err.status : postStatus,
      err instanceof GithubApiError && err.status === 422
        ? "The file was not returned inline. Try a smaller file."
        : "GitHub MCP read failed. Check the connection and repository access in Settings."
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
