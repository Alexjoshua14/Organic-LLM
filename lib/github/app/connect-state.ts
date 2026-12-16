import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { isProfileUuid } from "@/lib/connectors/repo-utils";
import { openFromStorage, sealForStorage } from "@/lib/crypto/stored-payload";

/**
 * The connect round trip's state: a random value and a PKCE verifier, sealed per user with the
 * app's storage encryption into an httpOnly SameSite=Lax cookie that lives ten minutes and is
 * deleted on first use. Anything not `enc:` is refused, so no environment ever keeps the
 * verifier in a cookie as plaintext.
 */

export const GITHUB_CONNECT_COOKIE = "github_app_connect";
export const GITHUB_CONNECT_TTL_SECONDS = 600;

const stateSchema = z
  .object({
    state: z.string().min(32).max(128),
    verifier: z.string().min(43).max(128),
    owner: z.string(),
    stage: z.enum(["authorize", "install"]),
    redirectUri: z.string().url(),
    createdAt: z.number(),
    /** A Connect, Reconnect or Add organization click: relink accounts the user had unlinked. */
    explicit: z.boolean(),
  })
  .strict();

export type GithubConnectState = z.infer<typeof stateSchema>;

function context(owner: string) {
  if (!isProfileUuid(owner)) throw new Error("GitHub connect state unavailable");

  return { userId: owner, threadId: "github-connect", fieldName: "github_connect.state" } as const;
}

export function createGithubConnectState(
  owner: string,
  stage: GithubConnectState["stage"],
  redirectUri: string,
  now = Date.now(),
  explicit = false
): GithubConnectState {
  return {
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(48).toString("base64url"),
    owner,
    stage,
    redirectUri,
    createdAt: now,
    explicit,
  };
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function sealGithubConnectState(
  value: GithubConnectState,
  encrypt?: Parameters<typeof sealForStorage>[2]
): string {
  const sealed = sealForStorage(JSON.stringify(value), context(value.owner), encrypt);

  if (!sealed.startsWith("enc:")) throw new Error("GitHub connect state unavailable");

  return sealed;
}

/**
 * Opens and checks the cookie against the signed-in owner, the returned `state` and the stage.
 * Returns null on any mismatch, expiry or tampering.
 */
export function openGithubConnectState(
  cookie: string | undefined,
  owner: string,
  returnedState: string | null,
  stage: GithubConnectState["stage"],
  now = Date.now()
): GithubConnectState | null {
  if (!cookie?.startsWith("enc:") || !returnedState) return null;
  let raw: string | null;

  try {
    raw = openFromStorage(cookie, context(owner));
  } catch {
    return null;
  }
  if (!raw) return null;
  let value: GithubConnectState;

  try {
    const parsed = stateSchema.safeParse(JSON.parse(raw));

    if (!parsed.success) return null;
    value = parsed.data;
  } catch {
    return null;
  }

  const a = new TextEncoder().encode(value.state);
  const b = new TextEncoder().encode(returnedState);

  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (value.owner !== owner || value.stage !== stage) return null;
  if (now - value.createdAt > GITHUB_CONNECT_TTL_SECONDS * 1000 || value.createdAt > now + 60_000) {
    return null;
  }

  return value;
}

export function githubAuthorizeUrl(clientId: string, value: GithubConnectState): string {
  const url = new URL("https://github.com/login/oauth/authorize");

  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", value.redirectUri);
  url.searchParams.set("state", value.state);
  url.searchParams.set("code_challenge", codeChallenge(value.verifier));
  url.searchParams.set("code_challenge_method", "S256");

  return url.toString();
}
