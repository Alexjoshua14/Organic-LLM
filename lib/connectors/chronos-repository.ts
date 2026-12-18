import "server-only";

import { z } from "zod";

import {
  limitChronosRepositoryRead,
  type ChronosRepositoryLimiter,
} from "@/lib/rate-limit/chronos-repository";

const MAX_GRANT_LIFETIME_MS = 24 * 60 * 60 * 1000;
const READ_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 4096;

const grantSchema = z.strictObject({
  subject: z.string().regex(/^user_[A-Za-z0-9]{1,128}$/),
  repository: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/),
  repositoryId: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

const summarySchema = z.strictObject({
  repository: z.string(),
  repositoryId: z.number().int().positive(),
  defaultBranch: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\x00-\x20\x7f]+$/),
  headSha: z.string().regex(/^[0-9a-f]{40}$/),
});

export type ChronosRepositorySummary = z.infer<typeof summarySchema>;

type ReadOptions = {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  limit?: ChronosRepositoryLimiter;
};

function readConfig(env: NodeJS.ProcessEnv, now: number) {
  if (!env.CHRONOS_REPO_READ_ORIGIN || !env.CHRONOS_REPO_READ_GRANT) return null;

  try {
    const origin = new URL(env.CHRONOS_REPO_READ_ORIGIN);

    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    )
      return null;

    const grant = grantSchema.parse(JSON.parse(env.CHRONOS_REPO_READ_GRANT));
    const repo = grant.repository.split("/")[1];

    if (
      repo === "." ||
      repo === ".." ||
      repo.endsWith(".git") ||
      grant.expiresAt <= now ||
      grant.expiresAt > now + MAX_GRANT_LIFETIME_MS
    )
      return null;

    return { ...grant, origin };
  } catch {
    return null;
  }
}

function configForUser(userId: string, env: NodeJS.ProcessEnv, now: number) {
  const config = readConfig(env, now);

  return config?.subject === userId ? config : null;
}

/** Only the authorized user gets the repository and graph link. */
export function chronosRepositoryForUser(userId: string) {
  const config = configForUser(userId, process.env, Date.now());

  if (!config) return null;

  return {
    repository: config.repository,
    href: new URL(`/repo/${config.repository}`, config.origin).href,
  };
}

async function readSummary(response: Response) {
  if (!response.body) throw new Error("Chronos response is empty");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";

  try {
    while (true) {
      const chunk = await reader.read();

      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("Chronos response exceeds the size limit");
      }
      json += decoder.decode(chunk.value, { stream: true });
    }

    return summarySchema.parse(JSON.parse(json + decoder.decode()));
  } finally {
    reader.releaseLock();
  }
}

function json(body: unknown, status: number, retryAfter?: string | null) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });

  if (retryAfter && /^[1-9]\d{0,5}$/.test(retryAfter)) headers.set("Retry-After", retryAfter);

  return Response.json(body, { status, headers });
}

/** getUserId resolves the server's Clerk session. The request supplies only the repository. */
export async function handleChronosRepositoryRead(
  request: Request,
  getUserId: () => Promise<string | null>,
  options: ReadOptions = {}
) {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  let userId: string | null;

  try {
    userId = await getUserId();
  } catch {
    return json({ error: "Authentication unavailable" }, 503);
  }
  if (!userId) return json({ error: "Unauthorized" }, 401);

  const params = new URL(request.url).searchParams;
  const now = options.now ?? Date.now;
  const config = configForUser(userId, options.env ?? process.env, now());

  if (!config || params.size !== 1 || params.get("repo") !== config.repository) {
    return json({ error: "Repository unavailable" }, 404);
  }

  try {
    const limit = await (options.limit ?? limitChronosRepositoryRead)(config.subject);

    if (limit.reason === "timeout" || typeof limit.success !== "boolean") {
      return json({ error: "Repository temporarily unavailable" }, 503);
    }
    if (!limit.success) {
      const retryAfter = Math.max(1, Math.ceil((limit.reset - now()) / 1000));

      if (!Number.isSafeInteger(retryAfter)) {
        return json({ error: "Repository temporarily unavailable" }, 503);
      }

      return json({ error: "Too many requests" }, 429, String(retryAfter));
    }
  } catch {
    return json({ error: "Repository temporarily unavailable" }, 503);
  }

  const remaining = config.expiresAt - now();

  if (remaining <= 0) return json({ error: "Repository unavailable" }, 404);

  const url = new URL("/api/integrations/organic/repository", config.origin);
  const deadline = AbortSignal.timeout(Math.min(remaining, READ_TIMEOUT_MS));

  url.searchParams.set("repo", config.repository);

  try {
    const upstream = await (options.fetch ?? fetch)(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${config.token}`,
        "X-Organic-Subject": userId,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([request.signal, deadline]),
    });

    if (upstream.status !== 200) {
      await upstream.body?.cancel();
      if (upstream.status === 404) return json({ error: "Repository unavailable" }, 404);
      if (upstream.status === 429) {
        return json({ error: "Too many requests" }, 429, upstream.headers.get("Retry-After"));
      }
      if (upstream.status === 503) return json({ error: "Chronos temporarily unavailable" }, 503);

      return json({ error: "Chronos read failed" }, 502);
    }

    const summary = await readSummary(upstream);

    if (summary.repository !== config.repository || summary.repositoryId !== config.repositoryId) {
      return json({ error: "Chronos read failed" }, 502);
    }
    if (now() >= config.expiresAt) return json({ error: "Repository unavailable" }, 404);

    return json(summary, 200);
  } catch {
    return json({ error: "Chronos read failed" }, 502);
  }
}
