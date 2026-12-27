import "server-only";

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { APP_VERSION, RELEASE_BUILD_ID } from "@/lib/app-version";
import { PreviewRevisionSchema, type PreviewManifest } from "@/lib/schemas/preview-manifest";
import { parsePreviewManifest, publicPullRequestUrl } from "./preview-manifest";
import type { ReleaseSnapshot } from "./versions";

type ReleaseEnv = Record<string, string | undefined>;
type Release = {
  kind: "production" | "preview" | "combined" | "development" | "unknown";
  sha: string | null;
  manifest: PreviewManifest | null;
};

export function readSnapshot(): ReleaseSnapshot | null {
  if (!RELEASE_BUILD_ID) return null;
  try {
    const data = readFileSync(join(process.cwd(), ".release-notes.json"));

    if (createHash("sha256").update(data).digest("hex") !== RELEASE_BUILD_ID) return null;

    return JSON.parse(data.toString("utf8"));
  } catch {
    return null;
  }
}

/** Never infer a deployment from a manifest, a mutable branch tip or semver alone. */
export function resolveRelease(
  version: string = APP_VERSION,
  env: ReleaseEnv = process.env,
  build = readSnapshot()
): Release {
  const unknown: Release = { kind: "unknown", sha: null, manifest: null };
  const kind = env.VERCEL_ENV;
  const local = env.ORGANIC_DEPLOYMENT === "aetherion";
  const raw = env.ORGANIC_PREVIEW_MANIFEST;
  const manifest = parsePreviewManifest(raw);

  if (env.NODE_ENV === "development" || kind === "development") {
    return { ...unknown, kind: "development" };
  }
  if (!build || build.version !== version || build.source === "unavailable") return unknown;
  if (local && (kind !== undefined || env.VERCEL_GIT_COMMIT_SHA !== undefined)) return unknown;
  if (!local && (env.ORGANIC_DEPLOYMENT !== undefined || env.ORGANIC_RELEASE_SHA !== undefined)) {
    return unknown;
  }

  const sha = PreviewRevisionSchema.safeParse(
    local ? env.ORGANIC_RELEASE_SHA : env.VERCEL_GIT_COMMIT_SHA
  ).data;

  if (!sha || (raw !== undefined && manifest?.sha !== sha)) return unknown;
  if (
    build.source === "git" &&
    (build.steps[0]?.sha !== sha || build.steps[0]?.version !== version)
  )
    return unknown;

  if (local) {
    return manifest ? { kind: "combined", sha, manifest } : unknown;
  }
  if (kind !== "preview" && kind !== "production") return unknown;
  if (build.source !== "git" || (kind === "production" && manifest)) return unknown;

  return { kind, sha, manifest };
}

export type AdminReleasePr = {
  number: number;
  title: string;
  sha: string;
  description: string | null;
  path: string | null;
  prUrl: string;
};

export type AdminReleasePayload = {
  buildId: string;
  version: string;
  versionLabel: string;
  sha: string | null;
  isPreview: boolean;
  manifestAvailable: boolean;
  deployedAt: string | null;
  prs: AdminReleasePr[];
};

/** Read only after requireAdmin(). Never ship this payload on a public route. */
export function buildAdminReleasePayload(
  version: string,
  env: ReleaseEnv = process.env,
  build = readSnapshot()
): AdminReleasePayload {
  const { sha, kind, manifest } = resolveRelease(version, env, build);

  return {
    buildId: RELEASE_BUILD_ID,
    version,
    versionLabel: `v${version}`,
    sha: sha?.slice(0, 8) ?? null,
    isPreview: kind === "preview" || kind === "combined",
    manifestAvailable: manifest != null,
    deployedAt: manifest?.deployedAt ?? null,
    prs:
      manifest?.prs.map((pr) => ({
        number: pr.number,
        title: pr.title,
        sha: pr.sha.slice(0, 8),
        description: pr.description ?? null,
        path: pr.path ?? null,
        prUrl: publicPullRequestUrl(pr.number),
      })) ?? [],
  };
}
