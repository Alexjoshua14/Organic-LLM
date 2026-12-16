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

/** The registered callback. `NEXT_PUBLIC_APP_URL` wins over the request's own origin behind a tunnel. */
export function githubCallbackUrl(requestUrl: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");

  return `${configured || new URL(requestUrl).origin}${GITHUB_APP_CALLBACK_PATH}`;
}

export function settingsUrl(requestUrl: string, result: string): URL {
  const url = new URL("/settings", requestUrl);

  url.searchParams.set("tab", "connectors");
  url.searchParams.set("github", result);

  return url;
}

export const GITHUB_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/api/profile/connectors/github",
  secure: process.env.NODE_ENV === "production",
};
