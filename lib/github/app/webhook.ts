import type { FetchLike } from "@/lib/github/app/api";

import { createHmac, timingSafeEqual } from "node:crypto";

import {
  confirmGithubRevocation,
  refreshGithubLinks,
  type GithubAppServiceDeps,
} from "@/lib/github/app/service";

/** `X-Hub-Signature-256` over the raw body, compared in constant time. */
export function verifyGithubWebhookSignature(
  secret: string,
  rawBody: string,
  header: string | null
): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const encoder = new TextEncoder();
  const expected = encoder.encode(
    "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")
  );
  const given = encoder.encode(header);

  return given.length === expected.length && timingSafeEqual(given, expected);
}

type Payload = Record<string, unknown>;

function record(value: unknown): Payload | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : null;
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export type GithubWebhookOutcome = "applied" | "ignored";

/** GitHub drops a delivery after 10 seconds. Stop our own calls before that. */
export const GITHUB_WEBHOOK_BUDGET_MS = 8_000;

function withDeadline(fetchImpl: FetchLike, signal: AbortSignal): FetchLike {
  return (input, init) =>
    fetchImpl(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
    });
}

/**
 * Apply a verified webhook so GitHub-side changes show without a manual refresh. GitHub sends
 * `installation`, `installation_repositories` and `github_app_authorization` to every App.
 *
 * GitHub promises no order and never redelivers on its own, so a delivery is a hint:
 * - Anything that would add access, or delete a sign-in, is checked with GitHub first.
 * - `deleted`, `suspend` and `unsuspend` are applied directly. Installation ids are never reused,
 *   and GitHub itself refuses tokens for a suspended installation.
 * - Replays are harmless, because every write is idempotent. The status check heals a missed one.
 *
 * Throws when a check couldn't finish, so GitHub records the delivery as failed.
 */
export async function applyGithubWebhook(
  service: GithubAppServiceDeps,
  event: string,
  payload: unknown,
  signal: AbortSignal = AbortSignal.timeout(GITHUB_WEBHOOK_BUDGET_MS)
): Promise<GithubWebhookOutcome> {
  const deps = { ...service, fetch: withDeadline(service.fetch, signal) };
  const { store } = deps;
  const body = record(payload);
  const action = typeof body?.action === "string" ? body.action : "";
  const installationId = positiveInt(record(body?.installation)?.id);
  const senderId = positiveInt(record(body?.sender)?.id);

  /** Every Organic user signed in as the sender, each on their own: one failure stops no other. */
  async function forSender(run: (owner: string) => Promise<unknown>): Promise<void> {
    const owners = senderId ? await store.ownersForGithubUser(senderId) : [];
    const results = await Promise.allSettled(owners.map(run));

    if (results.some((result) => result.status === "rejected")) {
      throw new Error("GitHub webhook check incomplete");
    }
  }

  if (event === "installation" && installationId) {
    switch (action) {
      case "deleted":
        await store.setStatusForInstallation(installationId, "removed", ["active", "suspended"]);

        return "applied";
      case "suspend":
        await store.setStatusForInstallation(installationId, "suspended", ["active"]);

        return "applied";
      case "unsuspend":
        await store.setStatusForInstallation(installationId, "active", ["suspended"]);

        return "applied";
      case "created":
        // Also covers an install whose setup redirect never arrived.
        await forSender((owner) => refreshGithubLinks(deps, owner));

        return "applied";
      default:
        return "ignored";
    }
  }

  if (event === "installation_repositories" && installationId) {
    const selection =
      body?.repository_selection === "all" || body?.repository_selection === "selected"
        ? body.repository_selection
        : null;

    // The payload carries the change, not the total; the next status check recounts.
    await store.setRepoCountForInstallation(installationId, selection, null);

    return "applied";
  }

  if (event === "github_app_authorization" && action === "revoked" && senderId) {
    await forSender((owner) => confirmGithubRevocation(deps, owner));

    return "applied";
  }

  return "ignored";
}
