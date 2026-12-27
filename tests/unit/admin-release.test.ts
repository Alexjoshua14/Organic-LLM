import { describe, expect, mock, test } from "bun:test";

import { createAdminReleaseHandler } from "@/lib/api/admin-release-handler";
import {
  buildAdminReleasePayload,
  parsePreviewManifest,
  publicPullRequestUrl,
  sanitizeInternalPath,
} from "@/lib/release-notes/preview-manifest";

const validManifest = {
  sha: "abcdef1234567890",
  deployedAt: "2026-12-13T08:00:00.000Z",
  prs: [
    {
      number: 206,
      title: "Rabbit Hole composer docking",
      sha: "deadbeef",
      description: "Dock the composer outside article scroll on phone and desktop.",
      path: "/rabbitholes",
    },
    {
      number: 190,
      title: "Jev Stage speak progress",
      sha: "cafebabe",
      path: "/sandbox/platform",
    },
  ],
};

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

    expect(parsed?.sha).toBe("abcdef12");
    expect(parsed?.prs[0]?.path).toBe("/rabbitholes");
    expect(parsed?.prs[1]?.path).toBeUndefined();
    expect(publicPullRequestUrl(206)).toBe(
      "https://github.com/Alexjoshua14/Organic-LLM/pull/206"
    );
  });

  test("returns null for missing, oversized, or invalid manifests", () => {
    expect(parsePreviewManifest(undefined)).toBeNull();
    expect(parsePreviewManifest("")).toBeNull();
    expect(parsePreviewManifest("{")).toBeNull();
    expect(parsePreviewManifest(JSON.stringify({ sha: "nope", deployedAt: "x", prs: [] }))).toBeNull();
    expect(parsePreviewManifest("x".repeat(65 * 1024))).toBeNull();
  });

  test("buildAdminReleasePayload stays graceful without a manifest", () => {
    const payload = buildAdminReleasePayload("0.29.0", {
      VERCEL_GIT_COMMIT_SHA: "1234567890abcdef",
    });

    expect(payload).toEqual({
      version: "0.29.0",
      versionLabel: "v0.29.0",
      sha: "12345678",
      isPreview: false,
      manifestAvailable: false,
      deployedAt: null,
      prs: [],
    });
  });

  test("buildAdminReleasePayload surfaces allowlisted deep links for admins only consumers", () => {
    const payload = buildAdminReleasePayload("0.29.0", {
      ORGANIC_PREVIEW_MANIFEST: JSON.stringify(validManifest),
      VERCEL_ENV: "preview",
    });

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
      readRelease: () =>
        buildAdminReleasePayload("0.29.0", {
          ORGANIC_PREVIEW_MANIFEST: JSON.stringify(validManifest),
        }),
    });

    const response = await handler();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.manifestAvailable).toBe(true);
    expect(body.prs).toHaveLength(2);
    expect(body.prs[0].path).toBe("/rabbitholes");
  });
});
