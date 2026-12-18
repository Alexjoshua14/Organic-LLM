import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { handleChronosRepositoryRead } from "@/lib/connectors/chronos-repository";
import type { ChronosRepositoryLimiter } from "@/lib/rate-limit/chronos-repository";

const chronosWorktree = process.env.CHRONOS_FIXTURE_WORKTREE;
const origin = "https://chronos.fixture.test";
const repository = "fixture/project";
const subject = "user_Fixture";
const token = "a".repeat(43);
const headSha = "b".repeat(40);

test.skipIf(!chronosWorktree)("Organic and Chronos bridge over two synthetic loopback servers", async () => {
  const chronosDir = resolve(chronosWorktree!);
  const childEntry = resolve(chronosDir, "tests/fixtures/organic-repository-server.ts");
  const expiresAt = Date.now() + 60_000;
  const grant = { subject, repository, repositoryId: 123, expiresAt };
  const env = {
    CHRONOS_REPO_READ_ORIGIN: origin,
    CHRONOS_REPO_READ_GRANT: JSON.stringify({ ...grant, token }),
  };
  const ready = Promise.withResolvers<number>();
  const child = Bun.spawn([process.execPath, "--no-env-file", "--conditions=react-server", childEntry], {
    cwd: chronosDir,
    env: {
      CHRONOS_ORGANIC_READ_GRANT: JSON.stringify({
        ...grant,
        tokenSha256: createHash("sha256").update(token).digest("hex"),
      }),
    },
    stderr: "inherit",
    ipc(message) {
      const port = (message as { port?: number } | null)?.port;
      if (typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65535) {
        ready.resolve(port);
      }
    },
    onExit(_process, code) {
      ready.reject(new Error(`Chronos fixture exited before readiness (code ${code})`));
    },
  });
  const readinessTimeout = setTimeout(() => ready.reject(new Error("Chronos fixture did not start")), 5000);
  let organic: ReturnType<typeof Bun.serve> | undefined;

  try {
    const chronosPort = await ready.promise;
    clearTimeout(readinessTimeout);

    let outbound = 0;
    let githubReads = 0;
    let mode = "success";
    let organicLimit: Awaited<ReturnType<ChronosRepositoryLimiter>> = {
      success: true,
      reset: expiresAt,
    };

    const transport = (async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(origin);
      expect(url.pathname).toBe("/api/integrations/organic/repository");
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);

      expect(headers.get("authorization")).toBe(`Bearer ${token}`);
      expect(headers.get("x-organic-subject")).toBe(subject);
      expect(headers.has("cookie")).toBe(false);
      headers.set("x-fixture-mode", mode);

      // Map the HTTPS test origin onto the loopback server without changing app transport policy.
      outbound++;
      const response = await fetch(new URL(url.pathname + url.search, `http://127.0.0.1:${chronosPort}`), {
        ...init,
        headers,
      });

      githubReads += Number(response.headers.get("x-fixture-github-reads"));
      return response;
    }) as typeof fetch;

    organic = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname !== "/api/connectors/chronos/repository") {
          return new Response(null, { status: 404 });
        }
        // Synthetic session identities are resolved at this fixture boundary, not by app headers.
        const session = request.headers.get("cookie");
        const userId = session === "fixture=owner" ? subject : session === "fixture=other" ? "user_Other" : null;

        return handleChronosRepositoryRead(request, async () => userId, {
          env,
          fetch: transport,
          limit: async (id) => {
            expect(id).toBe(subject);
            return organicLimit;
          },
        });
      },
    });

    const read = (cookie?: string, repo = repository) =>
      fetch(`http://127.0.0.1:${organic!.port}/api/connectors/chronos/repository?repo=${encodeURIComponent(repo)}`, {
        headers: { ...(cookie && { cookie }), "x-organic-subject": subject },
      });

    const snapshot = await read("fixture=owner");
    expect(snapshot.status).toBe(200);
    expect(snapshot.headers.get("cache-control")).toBe("private, no-store");
    const body = await snapshot.text();
    expect(JSON.parse(body)).toEqual({ repository, repositoryId: 123, defaultBranch: "feature/graph", headSha });
    expect(body).not.toContain(token);
    expect(snapshot.headers.has("x-fixture-github-reads")).toBe(false);
    expect(outbound).toBe(1);
    expect(githubReads).toBe(2);

    expect((await read()).status).toBe(401);
    expect((await read("fixture=other")).status).toBe(404);
    expect((await read("fixture=owner", "fixture/other")).status).toBe(404);
    organicLimit = { success: false, reset: expiresAt };
    const organicThrottled = await read("fixture=owner");
    expect(organicThrottled.status).toBe(429);
    expect(Number(organicThrottled.headers.get("retry-after"))).toBeGreaterThan(0);
    organicLimit = { success: true, reset: 0, reason: "timeout" };
    expect((await read("fixture=owner")).status).toBe(503);
    expect(outbound).toBe(1);
    expect(githubReads).toBe(2);

    organicLimit = { success: true, reset: expiresAt };
    mode = "limited";
    const chronosThrottled = await read("fixture=owner");
    expect(chronosThrottled.status).toBe(429);
    expect(chronosThrottled.headers.get("retry-after")).toBe("30");
    expect(githubReads).toBe(2);

    mode = "private";
    expect((await read("fixture=owner")).status).toBe(404);
    expect(outbound).toBe(3);
    expect(githubReads).toBe(3);
  } finally {
    clearTimeout(readinessTimeout);
    await organic?.stop(true);
    child.kill();
    await child.exited;
  }
}, 15_000);
