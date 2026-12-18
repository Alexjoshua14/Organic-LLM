import { expect, mock, test } from "bun:test";
import * as clerk from "@clerk/nextjs/server";

import { GET } from "@/app/api/connectors/chronos/repository/route";
import { handleChronosRepositoryRead } from "@/lib/connectors/chronos-repository";
import { mockModulePreservingReal } from "../helpers/module-mock";

const subject = "user_Fixture";
const token = "a".repeat(43);
const now = Date.UTC(2026, 0, 1);
const grant = { subject, token, repository: "fixture/project", repositoryId: 123, expiresAt: now + 60_000 };
const env = {
  CHRONOS_REPO_READ_ORIGIN: "https://chronos.test",
  CHRONOS_REPO_READ_GRANT: JSON.stringify(grant),
};
const snapshot = {
  repository: grant.repository,
  repositoryId: grant.repositoryId,
  defaultBranch: "feature/graph",
  headSha: "b".repeat(40),
};
const signedIn = async () => subject;

function request(query = "?repo=fixture%2Fproject") {
  return new Request(`https://organic.test/api/connectors/chronos/repository${query}`, {
    headers: {
      authorization: "Bearer browser-token",
      cookie: "session=browser-cookie",
      "x-organic-subject": "user_Impostor",
    },
  });
}

function connector(upstream = () => Response.json(snapshot)) {
  const transport = mock(async (_input: RequestInfo | URL, _init?: RequestInit) => upstream());
  const limit = mock(async (_subject: string) => ({ success: true, reset: now + 30_000 }));

  return {
    transport,
    limit,
    options: { env, now: () => now, fetch: transport as unknown as typeof fetch, limit },
  };
}

test("the Organic route authorizes through Clerk and denies reads when Redis is unconfigured", async () => {
  const clerkAuth = mock(async () => ({ userId: null as string | null }));
  const restoreAuth = mockModulePreservingReal("@clerk/nextjs/server", clerk, {
    auth: clerkAuth as unknown as typeof clerk.auth,
  });
  const originalFetch = globalThis.fetch;
  const originalOrigin = process.env.CHRONOS_REPO_READ_ORIGIN;
  const originalGrant = process.env.CHRONOS_REPO_READ_GRANT;
  const originalRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const originalRedisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const { transport, options } = connector();

  try {
    process.env.CHRONOS_REPO_READ_ORIGIN = env.CHRONOS_REPO_READ_ORIGIN;
    process.env.CHRONOS_REPO_READ_GRANT = JSON.stringify({ ...grant, expiresAt: Date.now() + 60_000 });
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    globalThis.fetch = options.fetch;

    expect((await GET(request())).status).toBe(401);
    expect(transport).not.toHaveBeenCalled();
    clerkAuth.mockResolvedValueOnce({ userId: subject });
    expect((await GET(request())).status).toBe(503);
    expect(transport).not.toHaveBeenCalled();
  } finally {
    restoreAuth();
    globalThis.fetch = originalFetch;
    if (originalOrigin === undefined) delete process.env.CHRONOS_REPO_READ_ORIGIN;
    else process.env.CHRONOS_REPO_READ_ORIGIN = originalOrigin;
    if (originalGrant === undefined) delete process.env.CHRONOS_REPO_READ_GRANT;
    else process.env.CHRONOS_REPO_READ_GRANT = originalGrant;
    if (originalRedisUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = originalRedisUrl;
    if (originalRedisToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = originalRedisToken;
  }
});

test("Organic sends the authenticated subject and bridge token only to the configured Chronos API", async () => {
  const { transport, options, limit } = connector();
  const response = await handleChronosRepositoryRead(request(), signedIn, options);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(snapshot);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(transport).toHaveBeenCalledTimes(1);
  expect(limit).toHaveBeenCalledWith(subject);
  const [url, init] = transport.mock.calls[0]!;
  expect(String(url)).toBe("https://chronos.test/api/integrations/organic/repository?repo=fixture%2Fproject");
  expect(new Headers(init?.headers)).toEqual(new Headers({
    Accept: "application/json", Authorization: `Bearer ${token}`, "X-Organic-Subject": subject,
  }));
  expect(init?.redirect).toBe("error");
  expect(init?.cache).toBe("no-store");
});

test("Organic fails closed for no session, wrong user or an unavailable authentication provider", async () => {
  const { transport, options, limit } = connector();
  expect((await handleChronosRepositoryRead(request(), async () => null, options)).status).toBe(401);
  expect((await handleChronosRepositoryRead(request(), async () => "user_Other", options)).status).toBe(404);
  const unavailable = async () => { throw new Error("Fixture auth unavailable"); };
  expect((await handleChronosRepositoryRead(request(), unavailable, options)).status).toBe(503);
  expect(transport).not.toHaveBeenCalled();
  expect(limit).not.toHaveBeenCalled();
});

test("Organic enforces its own Retry-After before contacting Chronos", async () => {
  const { transport, options } = connector();
  const response = await handleChronosRepositoryRead(request(), signedIn, {
    ...options,
    limit: async () => ({ success: false, reset: now + 12_500 }),
  });

  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("13");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(transport).not.toHaveBeenCalled();
});

test("Organic fails closed for a Redis timeout admission, invalid reset or unavailable limiter", async () => {
  const { transport, options } = connector();
  for (const limit of [
    async () => ({ success: true, reset: 0, reason: "timeout" }),
    async () => ({ success: false, reset: Number.NaN }),
    async () => { throw new Error("synthetic-upstream-detail"); },
  ]) {
    const response = await handleChronosRepositoryRead(request(), signedIn, { ...options, limit });

    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("synthetic-upstream-detail");
  }
  expect(transport).not.toHaveBeenCalled();
});

test("Organic does not contact Chronos if the limiter finishes after grant expiry", async () => {
  let time = now;
  const { transport, options } = connector();
  const response = await handleChronosRepositoryRead(request(), signedIn, {
    ...options,
    now: () => time,
    limit: async () => {
      time = grant.expiresAt;
      return { success: true, reset: time + 30_000 };
    },
  });

  expect(response.status).toBe(404);
  expect(transport).not.toHaveBeenCalled();
});

test("Organic rejects repository, identity and credential overrides in query parameters", async () => {
  const { transport, options } = connector();
  for (const query of ["?repo=fixture%2Fother", "?repo=fixture%2Fproject&subject=user_Other",
    "?repo=fixture%2Fproject&repo=fixture%2Fother", "?repo=fixture%2Fproject&url=https://other.test"]) {
    expect((await handleChronosRepositoryRead(request(query), signedIn, options)).status).toBe(404);
  }
  expect(transport).not.toHaveBeenCalled();
});

test("Organic denies expired or absent grants and refuses unsafe Chronos origins", async () => {
  const { transport, options } = connector();
  for (const value of [
    {},
    { ...env, CHRONOS_REPO_READ_GRANT: JSON.stringify({ ...grant, expiresAt: now }) },
    { ...env, CHRONOS_REPO_READ_GRANT: JSON.stringify({ ...grant, expiresAt: now + 86_400_001 }) },
    { ...env, CHRONOS_REPO_READ_ORIGIN: "http://chronos.test" },
    { ...env, CHRONOS_REPO_READ_ORIGIN: "https://user:password@chronos.test" },
    { ...env, CHRONOS_REPO_READ_ORIGIN: "https://chronos.test/api/mcp" },
  ]) {
    expect((await handleChronosRepositoryRead(request(), signedIn, { ...options, env: value })).status).toBe(404);
  }
  expect(transport).not.toHaveBeenCalled();
});

test("Organic propagates safe throttling and never echoes upstream errors or credentials", async () => {
  for (const [status, expected] of [[401, 502], [404, 404], [429, 429], [503, 503], [302, 502]]) {
    const { options } = connector(() =>
      new Response("upstream-internal-secret", { status, headers: { "Retry-After": "12" } }));
    const response = await handleChronosRepositoryRead(request(), signedIn, options);
    expect(response.status).toBe(expected);
    expect(response.headers.get("retry-after")).toBe(status === 429 ? "12" : null);
    expect(await response.text()).not.toContain("upstream-internal-secret");
  }
});

test("Organic refuses mismatched scope, extra fields, invalid SHAs and oversized responses", async () => {
  for (const upstream of [
    () => Response.json({ ...snapshot, repository: "fixture/other" }),
    () => Response.json({ ...snapshot, repositoryId: 456 }),
    () => Response.json({ ...snapshot, token }),
    () => Response.json({ ...snapshot, headSha: "invalid-sha" }),
    () => new Response("a".repeat(4097)),
  ]) {
    const { options } = connector(upstream);
    expect((await handleChronosRepositoryRead(request(), signedIn, options)).status).toBe(502);
  }
});

test("Organic declines a response received after the grant expires", async () => {
  let time = now;
  const { options } = connector(() => {
    time = grant.expiresAt;
    return Response.json(snapshot);
  });
  const response = await handleChronosRepositoryRead(request(), signedIn, { ...options, now: () => time });
  expect(response.status).toBe(404);
});
