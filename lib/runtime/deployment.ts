/**
 * Server-only deployment identity for the per-turn runtime snapshot (COA-431).
 * Allowlisted names only — never echo raw env, hostnames, or IPs.
 */

export const RUNTIME_DEPLOYMENTS = [
  "aetherion",
  "vercel-preview",
  "vercel-production",
  "local",
] as const;

export type RuntimeDeployment = (typeof RUNTIME_DEPLOYMENTS)[number];

const DEPLOYMENT_SET = new Set<string>(RUNTIME_DEPLOYMENTS);

/** Full SHA from self-host or Vercel; anything else is treated as unknown. */
const SHA_RE = /^[0-9a-f]{7,40}$/i;

export type EnvLike = Record<string, string | undefined>;

/**
 * Resolve the deployment label from server env only.
 * `ORGANIC_DEPLOYMENT` wins when allowlisted; malformed values are ignored.
 * Otherwise map Vercel env, else `local`.
 */
export function resolveRuntimeDeployment(env: EnvLike = process.env): RuntimeDeployment {
  const organic = env.ORGANIC_DEPLOYMENT?.trim().toLowerCase();

  if (organic && DEPLOYMENT_SET.has(organic)) {
    return organic as RuntimeDeployment;
  }

  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();

  if (vercelEnv === "production") {
    return "vercel-production";
  }
  if (vercelEnv === "preview" || vercelEnv === "development") {
    return "vercel-preview";
  }
  if (env.VERCEL === "1") {
    return "vercel-preview";
  }

  return "local";
}

/**
 * Short commit SHA (7 hex chars) from `ORGANIC_RELEASE_SHA` or `VERCEL_GIT_COMMIT_SHA`.
 * Malformed or missing → `unknown`.
 */
export function resolveRuntimeShortSha(env: EnvLike = process.env): string {
  const raw = (env.ORGANIC_RELEASE_SHA ?? env.VERCEL_GIT_COMMIT_SHA ?? "").trim();

  if (!SHA_RE.test(raw)) return "unknown";

  return raw.toLowerCase().slice(0, 7);
}
