import { auth } from "@clerk/nextjs/server";

import { isAdminUser } from "@/lib/admin/read-admin-profile";
import { threadReferenceActor } from "@/lib/chat/thread-reference-actor";
import { parseErgonTicketId } from "@/lib/chat/ergon-ticket-id";
import { loadTicketQuickView } from "@/lib/chat/ergon-ticket-quick-view";
import { checkExternalFetchLimit } from "@/lib/rate-limit/external-fetch";

const MAX_REQUEST_BYTES = 512;
const NO_STORE = { "Cache-Control": "no-store" };

async function readBoundedJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length"));

  if (Number.isFinite(length) && length > MAX_REQUEST_BYTES) {
    throw new RangeError("Request too large");
  }

  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();

      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new RangeError("Request too large");
      }
      chunks.push(value);
    }

    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (error instanceof RangeError) throw error;

    return null;
  } finally {
    reader.releaseLock();
  }
}

function statusForCode(code: string): number {
  switch (code) {
    case "invalid":
      return 400;
    case "unauthorized":
      return 401;
    case "disconnected":
    case "denied":
      return 403;
    case "not_found":
      return 404;
    case "rate_limited":
      return 429;
    default:
      return 502;
  }
}

export async function POST(request: Request) {
  try {
    const ownerId = await threadReferenceActor();

    if (!ownerId) {
      return Response.json(
        { ok: false, code: "unauthorized", message: "Sign in to view Ergon tickets." },
        { status: 401, headers: NO_STORE }
      );
    }

    const limit = await checkExternalFetchLimit(ownerId);

    if (!limit.success) {
      return Response.json(
        {
          ok: false,
          code: "rate_limited",
          message: "Too many lookups right now. Wait a moment and try again.",
        },
        { status: 429, headers: NO_STORE }
      );
    }

    let body: unknown;

    try {
      body = await readBoundedJson(request);
    } catch (error) {
      if (error instanceof RangeError) {
        return Response.json(
          { ok: false, code: "invalid", message: "Request too large." },
          { status: 413, headers: NO_STORE }
        );
      }

      return Response.json(
        { ok: false, code: "invalid", message: "Invalid request." },
        { status: 400, headers: NO_STORE }
      );
    }

    const bodyObject =
      body !== null && typeof body === "object" ? (body as Record<string, unknown>) : null;
    const id = parseErgonTicketId(bodyObject?.id);

    if (!id) {
      return Response.json(
        { ok: false, code: "invalid", message: "That doesn’t look like an Ergon ticket id." },
        { status: 400, headers: NO_STORE }
      );
    }

    const { userId: clerkUserId } = await auth();
    // Linked PR titles come from the deployment's GitHub token, which only admins may spend.
    const result = await loadTicketQuickView(ownerId, id, {
      canUseDeploymentGithub: async () => (clerkUserId ? isAdminUser(clerkUserId) : false),
    });

    if (!result.ok) {
      return Response.json(result, { status: statusForCode(result.code), headers: NO_STORE });
    }

    return Response.json(result, { headers: NO_STORE });
  } catch {
    return Response.json(
      { ok: false, code: "error", message: "Couldn’t load this ticket from Ergon." },
      { status: 500, headers: NO_STORE }
    );
  }
}
