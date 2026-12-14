import "server-only";

import type { requireProfileActor } from "@/lib/api/profile-actor";
import type { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import type { verifyGithubConnection } from "@/lib/github/mcp-read-client";

import { readJsonWithLimit } from "@/lib/api/persona-owner";
import {
  connectionStatus,
  githubConnectionInput,
  type GithubConnection,
} from "@/lib/github/connection";
import { GithubApiError } from "@/lib/github/read-client";

const statuses = {
  unauthorized: 401,
  not_permitted: 403,
  invalid: 400,
  rate_limited: 429,
  not_verified: 422,
  unavailable: 503,
} as const;

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

function fail(code: keyof typeof statuses) {
  return Response.json({ ok: false, code }, { headers, status: statuses[code] });
}

function success(record: GithubConnection | null) {
  return Response.json(
    { ok: true, connection: record ? connectionStatus(record) : null },
    { headers }
  );
}

function sameOrigin(req: Request) {
  const site = req.headers.get("sec-fetch-site");

  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin");

  if (!origin) return req.method === "GET";
  const url = new URL(req.url);
  const host = req.headers.get("host") || url.host;

  return (
    origin === "https://" + host ||
    (url.protocol === "http:" && /^localhost(?::\d+)?$/.test(host) && origin === "http://" + host)
  );
}

type Dependencies = {
  actor: typeof requireProfileActor;
  limit: (owner: string) => Promise<{ success: boolean }>;
  store: typeof githubConnectionStore;
  verify: typeof verifyGithubConnection;
};

export function githubConnectionHandler(deps: Dependencies) {
  return async (req: Request) => {
    try {
      if (!sameOrigin(req)) return fail("not_permitted");
      const { actor, error } = await deps.actor();

      if (error) return fail(error.status === 503 ? "unavailable" : "unauthorized");
      const owner = actor.sbUserId;

      if (req.method === "GET") return success(await deps.store.get(owner));
      if (req.method === "DELETE") {
        // Revocation must remain available if the upstream server or rate limiter is down.
        await deps.store.remove(owner);

        return success(null);
      }
      if (
        req.method !== "POST" ||
        req.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
      ) {
        return fail("invalid");
      }

      const input = githubConnectionInput.safeParse(
        await readJsonWithLimit(req, 4096).catch(() => null)
      );

      if (!input.success) return fail("invalid");
      if (!(await deps.limit(owner)).success) return fail("rate_limited");

      let verified: GithubConnection;

      try {
        verified = await deps.verify(input.data);
      } catch (err) {
        if (err instanceof GithubApiError) {
          if (err.status === 429) return fail("rate_limited");
          if ([401, 403, 404].includes(err.status)) return fail("not_permitted");
        }

        return fail("not_verified");
      }
      if (req.signal.aborted) return fail("unavailable");

      return success(await deps.store.save(owner, verified));
    } catch {
      return fail("unavailable");
    }
  };
}
