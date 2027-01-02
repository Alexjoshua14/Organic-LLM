/**
 * The Organic LLM GitHub App (COA-506). Separate from Chronos's App and from Clerk sign-in.
 * Register one App per host with the admin-only manifest page at /admin/github-app; it fills
 * every variable below. Values are server-only and never logged.
 */

export type GithubAppEnv = Record<string, string | undefined>;

export type GithubAppConfig = {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string;
};

/** The env vars the App needs, in the order the manifest page prints them. */
export const GITHUB_APP_ENV_VARS = [
  "GITHUB_APP_ID",
  "GITHUB_APP_SLUG",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_WEBHOOK_SECRET",
] as const;

/**
 * Read-only, and exactly what `lib/github/read-client.ts` calls. Every installation token is
 * minted with these and nothing more.
 */
export const GITHUB_APP_PERMISSIONS = {
  contents: "read",
  metadata: "read",
  pull_requests: "read",
  checks: "read",
  statuses: "read",
} as const;

/** One path serves both the OAuth callback and the App's Setup URL. */
export const GITHUB_APP_CALLBACK_PATH = "/api/profile/connectors/github/callback";
export const GITHUB_APP_WEBHOOK_PATH = "/api/webhooks/github";

function value(env: GithubAppEnv, name: string): string | undefined {
  return env[name]?.trim() || undefined;
}

/** Env files often store PEM newlines as `\n`. */
function privateKey(env: GithubAppEnv): string | undefined {
  const raw = value(env, "GITHUB_APP_PRIVATE_KEY");

  if (!raw) return undefined;
  const pem = raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;

  return pem.includes("BEGIN") ? pem : undefined;
}

export function githubAppConfig(env: GithubAppEnv = process.env): GithubAppConfig | null {
  const appId = value(env, "GITHUB_APP_ID");
  const slug = value(env, "GITHUB_APP_SLUG");
  const clientId = value(env, "GITHUB_APP_CLIENT_ID");
  const clientSecret = value(env, "GITHUB_APP_CLIENT_SECRET");
  const key = privateKey(env);
  const webhookSecret = value(env, "GITHUB_APP_WEBHOOK_SECRET");

  // A PEM pasted into the client secret would otherwise be sent to GitHub's token endpoint.
  if (!clientSecret || clientSecret.includes("BEGIN") || clientSecret.length > 256) return null;
  if (!appId || !/^\d+$/.test(appId) || !slug || !clientId || !key || !webhookSecret) return null;

  return { appId, slug, clientId, clientSecret, privateKey: key, webhookSecret };
}

/** Names only, never values. */
export function githubAppMissingEnv(env: GithubAppEnv = process.env): string[] {
  const missing = GITHUB_APP_ENV_VARS.filter((name) => !value(env, name));

  if (!missing.includes("GITHUB_APP_PRIVATE_KEY") && !privateKey(env)) {
    missing.push("GITHUB_APP_PRIVATE_KEY");
  }

  return missing;
}

export function githubInstallUrl(slug: string, state?: string): string {
  const url = new URL(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`);

  if (state) url.searchParams.set("state", state);

  return url.toString();
}

/** Where "Change repos" goes for one installation. */
export function githubInstallationSettingsUrl(link: {
  installationId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
}): string {
  return link.accountType === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(link.accountLogin)}/settings/installations/${link.installationId}`
    : `https://github.com/settings/installations/${link.installationId}`;
}
