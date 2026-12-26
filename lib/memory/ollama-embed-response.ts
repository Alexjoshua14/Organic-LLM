import { describeHttpFailure, isHtml } from "@/lib/health/describe-failure";

export type OllamaEmbedResponse = {
  embeddings?: number[][];
  embedding?: number[];
  error?: string;
};

/**
 * Parses an `/api/embed` reply. A gateway, access page or bot challenge in front of Ollama answers
 * with HTML or plain text; that becomes a named failure with the status instead of a bare
 * `SyntaxError`. The body is never echoed into the message.
 */
export async function readOllamaEmbedResponse(res: Response): Promise<OllamaEmbedResponse> {
  const body = await res.text();

  try {
    const data: unknown = JSON.parse(body);

    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new Error("Unexpected response shape");
    }
    const reply = data as OllamaEmbedResponse;

    if (!res.ok || reply.error) return { error: "Embedding request failed" };

    return reply;
  } catch {
    const reason =
      res.ok && isHtml(body)
        ? `Got a web page instead of JSON (${res.status}), possibly an access or login page`
        : res.ok
          ? "Expected an embedding response object"
          : describeHttpFailure(res, body).summary;

    throw new Error(`Ollama embed failed: ${reason}`);
  }
}
