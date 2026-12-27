import { describe, expect, mock, test } from "bun:test";

import { createAdminReleaseHandler } from "@/lib/api/admin-release-handler";
import {
  parsePreviewManifest,
  publicPullRequestUrl,
  sanitizeInternalPath,
} from "@/lib/release-notes/preview-manifest";

import { buildAdminReleasePayload, resolveRelease } from "@/lib/release-notes/identity";
import type { ReleaseSnapshot } from "@/lib/release-notes/versions";

const validManifest = {
  sha: "abcdef12" + "1".repeat(32),
  deployedAt: "2026-12-13T08:00:00.000Z",
  prs: [
    {
      number: 206,
      title: "Rabbit Hole composer docking",
      sha: "deadbeef".repeat(5),
      description: "Dock the composer outside article scroll on phone and desktop.",
      path: "/rabbitholes",
    },
    {
      number: 190,
      title: "Jev Stage speak progress",
      sha: "cafebabe".repeat(5),
      path: "/sandbox/platform",
    },
  ],
};

const build: ReleaseSnapshot = {
  id: "build",
  version: "0.29.0",
  source: "git",
  steps: [
    { sha: validManifest.sha, version: "0.29.0", commits: [], fragments: [], incomplete: false },
  ],
};
const preview = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_SHA: validManifest.sha,
  ORGANIC_PREVIEW_MANIFEST: JSON.stringify(validManifest),
};
const combined = {
  ORGANIC_DEPLOYMENT: "aetherion",
  ORGANIC_RELEASE_SHA: validManifest.sha,
  ORGANIC_PREVIEW_MANIFEST: JSON.stringify(validManifest),
};
const archive: ReleaseSnapshot = { ...build, source: "archive", steps: [] };

describe("preview manifest allowlists", () => {
  test("accepts safe internal paths and rejects traversal or foreign schemes", () => {
    expect(sanitizeInternalPath("/rabbitholes")).toBe("/rabbitholes");
    expect(sanitizeInternalPath("/settings?tab=connectors")).toBe("/settings?tab=connectors");
    expect(sanitizeInternalPath("/sandbox/subagents/cards")).toBe("/sandbox/subagents/cards");
    expect(sanitizeInternalPath("/chat/abc-123")).toBe("/chat/abc-123");

    expect(sanitizeInternalPath("https://evil.example/rabbitholes")).toBeNull();
    expect(sanitizeInternalPath("//evil.example")).toBeNull();
    expect(sanitizeInternalPath("/../etc/passwd")).toBeNull();
    expect(sanitizeInternalPath("/unknown-root")).toBeNull();
    expect(sanitizeInternalPath("/rabbitholes/<script>")).toBeNull();
    expect(sanitizeInternalPath("/settings?tab=<img>")).toBeNull();
    expect(sanitizeInternalPath("/rabbitholes#frag")).toBeNull();
  });

  test("parses a bounded manifest and drops unsafe paths without failing the entry", () => {
    const parsed = parsePreviewManifest(
      JSON.stringify({
        ...validManifest,
        prs: [
          { ...validManifest.prs[0], path: "/rabbitholes" },
          { ...validManifest.prs[1], path: "javascript:alert(1)" },
        ],
      })
    );

    expect(parsed?.sha).toBe(validManifest.sha);
    expect(parsed?.prs[0]?.path).toBe("/rabbitholes");
    expect(parsed?.prs[1]?.path).toBeUndefined();
    expect(publicPullRequestUrl(206)).toBe("https://github.com/Alexjoshua14/Organic-LLM/pull/206");
  });

  test("returns null for missing, oversized, or invalid manifests", () => {
    expect(parsePreviewManifest(undefined)).toBeNull();
    expect(parsePreviewManifest("")).toBeNull();
    expect(parsePreviewManifest("{")).toBeNull();
    expect(
      parsePreviewManifest(JSON.stringify({ sha: "nope", deployedAt: "x", prs: [] }))
    ).toBeNull();
    expect(parsePreviewManifest("x".repeat(65 * 1024))).toBeNull();
  });

  test("buildAdminReleasePayload stays graceful without a manifest", () => {
    const payload = buildAdminReleasePayload(
      "0.29.0",
      {
        VERCEL_ENV: "production",
        VERCEL_GIT_COMMIT_SHA: validManifest.sha,
      },
      build
    );

    expect(payload).toMatchObject({
      version: "0.29.0",
      versionLabel: "v0.29.0",
      sha: "abcdef12",
      isPreview: false,
      manifestAvailable: false,
      deployedAt: null,
      prs: [],
    });
  });

  test("buildAdminReleasePayload surfaces allowlisted deep links for admins only consumers", () => {
    const payload = buildAdminReleasePayload("0.29.0", preview, build);

    expect(payload.manifestAvailable).toBe(true);
    expect(payload.isPreview).toBe(true);
    expect(payload.prs[0]).toMatchObject({
      number: 206,
      path: "/rabbitholes",
      prUrl: "https://github.com/Alexjoshua14/Organic-LLM/pull/206",
      description: validManifest.prs[0].description,
    });
  });
});

describe("admin release handler", () => {
  test("rejects non-admins before reading release details", async () => {
    const readRelease = mock(() => buildAdminReleasePayload("0.29.0", {}));
    const handler = createAdminReleaseHandler({
      requireAdmin: async () => null,
      readRelease,
    });

    const response = await handler();

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "Forbidden" });
    expect(readRelease).not.toHaveBeenCalled();
  });

  test("returns the running release payload for admins", async () => {
    const handler = createAdminReleaseHandler({
      requireAdmin: async () => ({ clerkUserId: "clerk", sbUserId: "owner" }),
      readRelease: () => buildAdminReleasePayload("0.29.0", combined, archive),
    });

    const response = await handler();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.manifestAvailable).toBe(true);
    expect(body.prs).toHaveLength(2);
    expect(body.prs[0].path).toBe("/rabbitholes");
  });
});

test("a stale manifest cannot override the Vercel revision even with the same prefix", () => {
  const sha = "abcdef12" + "1".repeat(32);
  const payload = buildAdminReleasePayload(
    "0.29.0",
    {
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_SHA: sha,
      ORGANIC_PREVIEW_MANIFEST: JSON.stringify({
        ...validManifest,
        sha: "abcdef12" + "2".repeat(32),
      }),
    },
    build
  );

  expect(payload.manifestAvailable).toBe(false);
  expect(payload.prs).toEqual([]);
});

test("requires coherent host, full SHA, version and build metadata", () => {
  const resolve = (env: Record<string, string>, data: ReleaseSnapshot | null = build) =>
    resolveRelease(build.version, env, data);

  expect(resolve(preview).kind).toBe("preview");
  expect(resolve(combined, archive).kind).toBe("combined");
  expect(resolve({ NODE_ENV: "development" }).kind).toBe("development");
  for (const env of [
    {},
    { ORGANIC_PREVIEW_MANIFEST: preview.ORGANIC_PREVIEW_MANIFEST },
    { ...preview, VERCEL_ENV: "production" },
    { ...preview, ORGANIC_PREVIEW_MANIFEST: "{" },
    { ...preview, VERCEL_GIT_COMMIT_SHA: "abcdef12" },
    { ...combined, ORGANIC_RELEASE_SHA: "b".repeat(40) },
    { ...combined, ...preview },
  ]) {
    expect(resolve(env)).toEqual({ kind: "unknown", manifest: null, sha: null });
  }
  expect(resolve(preview, null).sha).toBeNull();
  expect(resolve(preview, archive).sha).toBeNull();
  expect(resolve(preview, { ...build, version: "0.30.0" }).sha).toBeNull();
  expect(
    resolve({ ...preview, VERCEL_GIT_COMMIT_SHA: "f".repeat(40), ORGANIC_PREVIEW_MANIFEST: "" }).sha
  ).toBeNull();
});
