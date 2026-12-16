import type { GithubConnectionStore } from "@/lib/github/app/types";

import { createHmac, timingSafeEqual } from "node:crypto";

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

/**
 * Apply a verified webhook so GitHub-side changes show without a manual refresh. GitHub sends
 * `installation`, `installation_repositories` and `github_app_authorization` to every App.
 * Every write is idempotent, so redelivery is safe.
 */
export async function applyGithubWebhook(
  store: GithubConnectionStore,
  event: string,
  payload: unknown,
  now = Date.now()
): Promise<GithubWebhookOutcome> {
  const body = record(payload);
  const action = typeof body?.action === "string" ? body.action : "";
  const installation = record(body?.installation);
  const installationId = positiveInt(installation?.id);
  const senderId = positiveInt(record(body?.sender)?.id);

  if (event === "installation" && installationId) {
    if (action === "deleted") {
      await store.setStatusForInstallation(installationId, "removed", ["active", "suspended"]);

      return "applied";
    }
    if (action === "suspend") {
      await store.setStatusForInstallation(installationId, "suspended", ["active"]);

      return "applied";
    }
    if (action === "unsuspend") {
      await store.setStatusForInstallation(installationId, "active", ["suspended"]);

      return "applied";
    }
    if (action === "created" && senderId) {
      // The sender installed it, so it is theirs to reach. This also covers an install whose
      // setup redirect never arrived.
      const account = record(installation?.account);
      const login = typeof account?.login === "string" ? account.login : null;
      const type =
        account?.type === "User" || account?.type === "Organization" ? account.type : null;

      if (!login || !type) return "ignored";
      const selection =
        installation?.repository_selection === "all" ||
        installation?.repository_selection === "selected"
          ? installation.repository_selection
          : null;
      const repos = Array.isArray(body?.repositories) ? body.repositories.length : null;

      for (const owner of await store.ownersForGithubUser(senderId)) {
        const existing = (await store.listLinks(owner)).find(
          (link) => link.installationId === installationId
        );

        if (existing && existing.status !== "removed") continue;
        await store.saveLinks(owner, [
          {
            installationId,
            accountLogin: login,
            accountType: type,
            status: "active",
            repoSelection: selection,
            repoCount: selection === "selected" ? repos : null,
            linkedAt: new Date(now).toISOString(),
          },
        ]);
        if (type === "Organization") await store.setPendingOrgRequest(owner, null);
      }

      return "applied";
    }

    return "ignored";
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
    // The user's tokens are dead. Drop them and keep the links, so the card shows "Reconnect".
    for (const owner of await store.ownersForGithubUser(senderId)) {
      await store.removeConnection(owner);
    }

    return "applied";
  }

  return "ignored";
}
