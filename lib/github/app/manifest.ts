import type { FetchLike } from "@/lib/github/app/api";

import {
  GITHUB_APP_CALLBACK_PATH,
  GITHUB_APP_PERMISSIONS,
  GITHUB_APP_WEBHOOK_PATH,
} from "@/lib/github/app/config";

/**
 * GitHub App Manifest registration (admin only): one click on GitHub creates the App with exactly
 * these settings, then GitHub hands back its credentials once. Run it once per host (dev and
 * prod); every URL comes from the host it runs on.
 */

export const GITHUB_MANIFEST_COOKIE = "github_app_manifest";
export const GITHUB_MANIFEST_CALLBACK_PATH = "/admin/github-app/created";

export function buildGithubAppManifest(input: { origin: string; name: string }) {
  const origin = input.origin.replace(/\/$/, "");

  return {
    name: input.name,
    url: origin,
    description: "Read-only access for Organic LLM's agents to the repositories you choose.",
    // Users install it on their own accounts and organizations, so it can't be private.
    public: true,
    hook_attributes: { url: `${origin}${GITHUB_APP_WEBHOOK_PATH}`, active: true },
    redirect_url: `${origin}${GITHUB_MANIFEST_CALLBACK_PATH}`,
    callback_urls: [`${origin}${GITHUB_APP_CALLBACK_PATH}`],
    setup_url: `${origin}${GITHUB_APP_CALLBACK_PATH}`,
    setup_on_update: true,
    // Connect signs in first, then links installations; authorizing during install is not needed.
    request_oauth_on_install: false,
    default_permissions: GITHUB_APP_PERMISSIONS,
    // installation, installation_repositories and github_app_authorization reach every App with
    // an active webhook; they are not subscribable events, so the list stays empty.
    default_events: [] as string[],
  };
}

export function githubManifestFormAction(state: string, organization?: string | null): string {
  const base = organization
    ? `https://github.com/organizations/${encodeURIComponent(organization)}/settings/apps/new`
    : "https://github.com/settings/apps/new";
  const url = new URL(base);

  url.searchParams.set("state", state);

  return url.toString();
}

export type GithubAppCredentials = {
  id: number;
  slug: string;
  name: string;
  htmlUrl: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  pem: string;
};

/** Exchange the one-time code for the new App's credentials. The response is never logged. */
export async function convertGithubAppManifest(
  code: string,
  fetchImpl: FetchLike = fetch
): Promise<GithubAppCredentials> {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(code)) throw new Error("Invalid manifest code");
  const response = await fetchImpl(
    `https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`,
    {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "organic-llm",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(12_000),
    }
  );

  if (!response.ok) throw new Error(`GitHub manifest conversion failed (${response.status})`);
  const body = (await response.json()) as Record<string, unknown>;
  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : "");

  if (
    typeof body.id !== "number" ||
    !text("slug") ||
    !text("client_id") ||
    !text("client_secret") ||
    !text("webhook_secret") ||
    !text("pem").includes("BEGIN")
  ) {
    throw new Error("GitHub manifest conversion returned incomplete credentials");
  }

  return {
    id: body.id,
    slug: text("slug"),
    name: text("name"),
    htmlUrl: text("html_url"),
    clientId: text("client_id"),
    clientSecret: text("client_secret"),
    webhookSecret: text("webhook_secret"),
    pem: text("pem"),
  };
}

/** The env block to paste. The PEM goes on one line with `\n` escapes, which config.ts reads. */
export function githubAppEnvBlock(credentials: GithubAppCredentials): string {
  return [
    `GITHUB_APP_ID=${credentials.id}`,
    `GITHUB_APP_SLUG=${credentials.slug}`,
    `GITHUB_APP_CLIENT_ID=${credentials.clientId}`,
    `GITHUB_APP_CLIENT_SECRET=${credentials.clientSecret}`,
    `GITHUB_APP_PRIVATE_KEY="${credentials.pem.trim().replace(/\r?\n/g, "\\n")}"`,
    `GITHUB_APP_WEBHOOK_SECRET=${credentials.webhookSecret}`,
  ].join("\n");
}
