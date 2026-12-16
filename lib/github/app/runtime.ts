import "server-only";

import type { GithubAppServiceDeps } from "@/lib/github/app/service";

import { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import { GITHUB_APP_CALLBACK_PATH, githubAppConfig } from "@/lib/github/app/config";

/** Production wiring for the App service. Null when this deployment has no App registered. */
export function githubAppDeps(): GithubAppServiceDeps | null {
  const config = githubAppConfig();

  return config
    ? { config, store: githubConnectionStore, fetch: (input, init) => fetch(input, init) }
    : null;
}

/**
 * The origin users reach this deployment at. `NEXT_PUBLIC_APP_URL` wins; otherwise the
 * tunnel's forwarded host and protocol, so a callback built behind Cloudflare isn't
 * `http://localhost:3000`.
 */
export function githubPublicOrigin(req: Request): string {
  return githubOriginFromHeaders(req.headers, new URL(req.url).origin);
}

/** The same, from headers alone (a server component has no Request). */
export function githubOriginFromHeaders(headers: Headers, fallback: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");

  if (configured) return configured;
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host");
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();

  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return fallback;
  const scheme =
    proto === "https" || proto === "http" ? proto : new URL(fallback).protocol.replace(":", "");

  return `${scheme}://${host}`;
}

/** The registered callback, on the public origin. */
export function githubCallbackUrl(req: Request): string {
  return `${githubPublicOrigin(req)}${GITHUB_APP_CALLBACK_PATH}`;
}

/** Back to Settings → Connectors. Relative, so it stays on whatever host the user is on. */
export function settingsUrl(result: string): string {
  return `/settings?${new URLSearchParams({ tab: "connectors", github: result })}`;
}

export const GITHUB_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/api/profile/connectors/github",
  secure: process.env.NODE_ENV === "production",
};
