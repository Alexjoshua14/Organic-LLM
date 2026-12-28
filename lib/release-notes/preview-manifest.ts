import "server-only";

import { PreviewManifestSchema, type PreviewManifest } from "@/lib/schemas/preview-manifest";

const MAX_MANIFEST_BYTES = 64 * 1024;

/** First path segment allowlist for in-app deep links. */
const ALLOWED_ROOTS = new Set([
  "admin",
  "blog",
  "chat",
  "dev",
  "ergon",
  "good-news",
  "multiagent",
  "onboarding",
  "profile",
  "rabbitholes",
  "release-notes",
  "sandbox",
  "settings",
  "showcase",
  "speak",
]);

const SAFE_SEGMENT = /^[\w.-]+$/;
const SAFE_QUERY_KEY = /^[\w.-]+$/;
const SAFE_QUERY_VALUE = /^[\w.-]*$/;

export const ORGANIC_PREVIEW_GITHUB_REPO = "Alexjoshua14/Organic-LLM";

/**
 * Allowlist an internal app path for deep links.
 * Rejects protocols, traversal, control characters, and unknown roots.
 */
export function sanitizeInternalPath(raw: string | undefined | null): string | null {
  if (raw == null) return null;

  const trimmed = raw.trim();

  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }

  if (/[\p{Cc}\s]|\.\./u.test(trimmed)) {
    return null;
  }

  let url: URL;

  try {
    url = new URL(trimmed, "https://organic.invalid");
  } catch {
    return null;
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== "organic.invalid" ||
    url.username ||
    url.password ||
    url.hash
  ) {
    return null;
  }

  const segments = url.pathname.split("/").filter(Boolean);

  if (segments.length === 0) {
    return null;
  }

  const [root, ...rest] = segments;

  if (!ALLOWED_ROOTS.has(root) || !rest.every((segment) => SAFE_SEGMENT.test(segment))) {
    return null;
  }

  for (const [key, value] of url.searchParams.entries()) {
    if (!SAFE_QUERY_KEY.test(key) || !SAFE_QUERY_VALUE.test(value)) {
      return null;
    }
  }

  const query = url.searchParams.toString();
  const path = `/${segments.join("/")}`;

  return query ? `${path}?${query}` : path;
}

export function publicPullRequestUrl(number: number): string {
  return `https://github.com/${ORGANIC_PREVIEW_GITHUB_REPO}/pull/${number}`;
}

export function parsePreviewManifest(raw: string | undefined | null): PreviewManifest | null {
  if (raw == null || raw === "") return null;

  if (raw.length > MAX_MANIFEST_BYTES || Buffer.byteLength(raw, "utf8") > MAX_MANIFEST_BYTES) {
    return null;
  }

  try {
    const parsed = PreviewManifestSchema.safeParse(JSON.parse(raw));

    if (!parsed.success) return null;

    return {
      ...parsed.data,
      prs: parsed.data.prs.map((pr) => ({
        ...pr,
        path: sanitizeInternalPath(pr.path) ?? undefined,
      })),
    };
  } catch {
    return null;
  }
}
