import type { ZodError } from "zod";

import { NextResponse } from "next/server";

import { serializeError } from "@/lib/llm/log-error";

export const GENERIC_SERVER_ERROR = "An unexpected error occurred";

export function logRouteError(
  logger: { error: (ctx: string, msg: string, err?: unknown) => void },
  context: string,
  error: unknown
): void {
  const serialized = serializeError(error);

  logger.error(context, serialized.message, serialized);
}

export function clientErrorResponse(status: number, publicMessage?: string): Response {
  const message = publicMessage ?? GENERIC_SERVER_ERROR;

  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function clientErrorJson(status: number, publicMessage?: string): NextResponse {
  const message = publicMessage ?? GENERIC_SERVER_ERROR;

  return NextResponse.json({ error: message }, { status });
}

export type InvalidRequestBody = {
  error: string;
  issues?: { path: string; message: string }[];
};

/**
 * Body for a request that failed schema validation. Outside production it lists each issue's
 * path and message, so a field a strict schema rejects is named instead of opaque. Production
 * keeps only the public message.
 */
export function invalidRequestBody(
  publicMessage: string,
  error: Pick<ZodError, "issues">
): InvalidRequestBody {
  if (process.env.NODE_ENV === "production") return { error: publicMessage };

  return {
    error: publicMessage,
    issues: error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    })),
  };
}
