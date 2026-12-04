import { mock } from "bun:test";
import { Logger } from "@/lib/logger";
import { registerUpstashRateLimitMocks } from "../../helpers/rate-limit-upstash";

// Keep routine route logs out of the report output. Warnings and errors still go to stderr.
Logger.prototype.log = () => {};

mock.module("server-only", () => ({}));
const testFont = { className: "eval", variable: "eval" };
mock.module("@/config/fonts", () => ({
  fontMono: testFont,
  fontInter: testFont,
  fontCommissioner: testFont,
  fontSatoshi: testFont,
}));
// The memory client otherwise probes Qdrant at import time, even with recall disabled.
mock.module("@/config/memory-qdrant-client", () => ({ getMemoryQdrantClient: () => ({}) }));
mock.module("@/lib/rabbit-holes/runOneGenerationStep", () => ({
  runOneGenerationStep: async () => {
    throw new Error("Unexpected rabbit-hole generation");
  },
}));
mock.module("@/lib/rabbit-holes/actions", () => ({
  generateQuickPreview: async () => {
    throw new Error("Unexpected rabbit-hole preview");
  },
}));
registerUpstashRateLimitMocks();

// Install before any SDK imports. The only route allowed is the test-owned in-process Ergon app.
type InProcessHandler = (request: Request) => Promise<Response>;
let handler: InProcessHandler | undefined;
export const blockedFetches: string[] = [];
export const ERGON_ORIGIN = "https://arcadia-ergon.eval.invalid";
export const MCP_URL = `${ERGON_ORIGIN}/mcp`;

export function setErgonEvalHandler(next: InProcessHandler | undefined) {
  handler = next;
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  if (request.url !== MCP_URL || !handler) {
    const url = new URL(request.url);
    blockedFetches.push(`${request.method} ${url.origin}${url.pathname}`);
    throw new Error("Arcadia Ergon replay eval blocks external fetches");
  }

  return handler(request);
}) as typeof fetch;
