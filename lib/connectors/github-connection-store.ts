import "server-only";

import type { GithubUserTokens } from "@/lib/github/app/api";
import type {
  GithubAppAuthorization,
  GithubConnectionStore,
  GithubDiscardedTokens,
  GithubInstallationLink,
  GithubInstallationStatus,
  GithubStoredConnection,
} from "@/lib/github/app/types";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { isProfileUuid } from "@/lib/connectors/repo-utils";
import { openFromStorage, sealForStorage } from "@/lib/crypto/stored-payload";
import {
  GITHUB_LEGACY_TTL_MS,
  githubConnection,
  type GithubConnection,
} from "@/lib/github/connection";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const TABLE = "github_connections";
const LINKS = "github_installation_links";
const GUARDS = "github_connection_guards";

function unavailable(): never {
  throw new Error("GitHub connection storage unavailable");
}

/** Each kind has its own AAD field, so one kind's ciphertext can never be opened as the other. */
function ownerContext(owner: string, fieldName: typeof LEGACY_FIELD | typeof APP_FIELD) {
  if (!isProfileUuid(owner)) unavailable();

  return { userId: owner, threadId: "github-connection", fieldName } as const;
}

const LEGACY_FIELD = "github_connection.payload" as const;
const APP_FIELD = "github_connection.app_tokens" as const;

const tokensSchema = z
  .object({
    accessToken: z.string().min(1).max(512),
    refreshToken: z.string().min(1).max(512).nullable(),
    expiresAt: z.number().nullable(),
    refreshExpiresAt: z.number().nullable(),
  })
  .strict();

// The development plaintext fallback for messages must never apply to credentials.
function seal(
  plaintext: string,
  owner: string,
  field: typeof LEGACY_FIELD | typeof APP_FIELD,
  encrypt?: Parameters<typeof sealForStorage>[2]
) {
  const sealed = sealForStorage(plaintext, ownerContext(owner, field), encrypt);

  if (!sealed.startsWith("enc:")) unavailable();

  return sealed;
}

function open<T>(
  owner: string,
  field: typeof LEGACY_FIELD | typeof APP_FIELD,
  ciphertext: string,
  schema: z.ZodType<T>
): T {
  if (!ciphertext.startsWith("enc:")) unavailable();
  const raw = openFromStorage(ciphertext, ownerContext(owner, field));

  if (!raw) unavailable();

  try {
    const value = schema.safeParse(JSON.parse(raw));

    if (value.success) return value.data;
  } catch {
    // JSON errors may quote the plaintext.
  }

  return unavailable();
}

export function sealGithubTokens(
  owner: string,
  tokens: GithubUserTokens,
  encrypt?: Parameters<typeof sealForStorage>[2]
): string {
  const valid = tokensSchema.safeParse(tokens);

  if (!valid.success) unavailable();

  return seal(JSON.stringify(valid.data), owner, APP_FIELD, encrypt);
}

export function openGithubTokens(owner: string, ciphertext: string): GithubUserTokens {
  return open(owner, APP_FIELD, ciphertext, tokensSchema);
}

export function sealGithubConnection(
  owner: string,
  connection: GithubConnection,
  encrypt?: Parameters<typeof sealForStorage>[2]
) {
  const valid = githubConnection.safeParse(connection);

  if (!valid.success) unavailable();

  return seal(JSON.stringify(valid.data), owner, LEGACY_FIELD, encrypt);
}

export function openGithubConnection(owner: string, ciphertext: string): GithubConnection {
  return open(owner, LEGACY_FIELD, ciphertext, githubConnection);
}

type ConnectionRow = {
  owner_id: string;
  ciphertext: string;
  kind: "pat" | "app";
  created_at: string;
  github_user_id: number | null;
  login: string | null;
  connection_id: string | null;
  generation: number;
  pending_org_request_at: string | null;
};

const ROW_COLUMNS =
  "owner_id,ciphertext,kind,created_at,github_user_id,login,connection_id,generation,pending_org_request_at";

export function connectionFromRow(
  row: ConnectionRow,
  now = Date.now()
): GithubStoredConnection | null {
  if (row.kind === "app") {
    if (!row.connection_id || !row.login || typeof row.github_user_id !== "number") unavailable();

    return {
      kind: "app",
      authorization: {
        owner: row.owner_id,
        githubUserId: Number(row.github_user_id),
        login: row.login,
        connectionId: row.connection_id,
        generation: row.generation,
        tokens: openGithubTokens(row.owner_id, row.ciphertext),
        pendingOrgRequestAt: row.pending_org_request_at,
      },
    };
  }

  // A legacy token past its window is treated as gone; the caller purges it.
  if (now - Date.parse(row.created_at) > GITHUB_LEGACY_TTL_MS) return null;

  return {
    kind: "pat",
    legacy: {
      owner: row.owner_id,
      createdAt: row.created_at,
      record: openGithubConnection(row.owner_id, row.ciphertext),
    },
  };
}

type LinkRow = {
  installation_id: number;
  account_id: number | null;
  account_login: string;
  account_type: "User" | "Organization";
  status: GithubInstallationStatus;
  repo_selection: "all" | "selected" | null;
  repo_count: number | null;
  linked_at: string;
};

const LINK_COLUMNS =
  "installation_id,account_id,account_login,account_type,status,repo_selection,repo_count,linked_at";

function linkFromRow(row: LinkRow): GithubInstallationLink {
  return {
    installationId: Number(row.installation_id),
    accountId: row.account_id === null ? null : Number(row.account_id),
    accountLogin: row.account_login,
    accountType: row.account_type,
    status: row.status,
    repoSelection: row.repo_selection,
    repoCount: row.repo_count,
    linkedAt: row.linked_at,
  };
}

function linkToRow(link: GithubInstallationLink): LinkRow {
  return {
    installation_id: link.installationId,
    account_id: link.accountId,
    account_login: link.accountLogin,
    account_type: link.accountType,
    status: link.status,
    repo_selection: link.repoSelection,
    repo_count: link.repoCount,
    linked_at: link.linkedAt,
  };
}

function authorizationFromRow(row: ConnectionRow): GithubAppAuthorization {
  const connection = connectionFromRow(row);

  if (connection?.kind !== "app") unavailable();

  return connection.authorization;
}

type DiscardedRow = { github_user_id: number; ciphertext: string; shared: boolean };

/** The row is already deleted, so a copy that can't be opened must not turn into a failure. */
function discardedFromRow(owner: string, row: DiscardedRow): GithubDiscardedTokens {
  let tokens: GithubUserTokens | null = null;

  try {
    tokens = openGithubTokens(owner, row.ciphertext);
  } catch {
    // Reported to the user as an unconfirmed revoke.
  }

  return { githubUserId: Number(row.github_user_id), tokens, shared: row.shared === true };
}

/**
 * Multi-step writes run as one database function each (docs/migrations/github_app_connections.sql),
 * so they hold across servers. Errors never carry the database's message.
 */
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabaseAdmin.rpc(name, args);

  if (error) unavailable();

  return data;
}

export const githubConnectionStore: GithubConnectionStore = {
  async guard(owner) {
    ownerContext(owner, APP_FIELD);
    const { data, error } = await supabaseAdmin
      .from(GUARDS)
      .select("revision,epoch,unlinks,github_user_id")
      .eq("owner_id", owner)
      .maybeSingle<{
        revision: number;
        epoch: number;
        unlinks: number;
        github_user_id: number | null;
      }>();

    if (error) unavailable();
    // No row yet reads as zero, which is what the first write creates.
    if (!data) return { revision: 0, epoch: 0, unlinks: 0, githubUserId: null };

    return {
      revision: Number(data.revision),
      epoch: Number(data.epoch),
      unlinks: Number(data.unlinks),
      githubUserId: data.github_user_id === null ? null : Number(data.github_user_id),
    };
  },

  async load(owner) {
    ownerContext(owner, APP_FIELD);
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .select(ROW_COLUMNS)
      .eq("owner_id", owner)
      .maybeSingle<ConnectionRow>();

    if (error) unavailable();
    if (!data) return null;
    const connection = connectionFromRow(data);

    if (!connection) {
      // Purge an expired legacy token. Only a `pat` row is ever deleted here.
      await supabaseAdmin.from(TABLE).delete().eq("owner_id", owner).eq("kind", "pat");
    }

    return connection;
  },

  async listLinks(owner) {
    ownerContext(owner, APP_FIELD);
    const { data, error } = await supabaseAdmin
      .from(LINKS)
      .select(LINK_COLUMNS)
      .eq("owner_id", owner)
      .order("linked_at", { ascending: true })
      .returns<LinkRow[]>();

    if (error) unavailable();

    return (data ?? []).map(linkFromRow);
  },

  async commitLinks(owner, expected, links, options) {
    ownerContext(owner, APP_FIELD);

    return (
      (await call("github_commit_links", {
        p_owner: owner,
        p_revision: expected.revision,
        p_connection_id: expected.connectionId,
        p_links: links.map(linkToRow),
        p_clear_pending: options?.clearPendingOrgRequest === true,
      })) === true
    );
  },

  async commitSignIn(owner, expected, value, links, options) {
    const connectionId = randomUUID();
    const data = (await call("github_commit_sign_in", {
      p_owner: owner,
      p_revision: expected.revision,
      p_epoch: expected.epoch,
      p_revocations: expected.revocations,
      p_connection_id: connectionId,
      p_github_user_id: value.githubUserId,
      p_login: value.login,
      p_ciphertext: sealGithubTokens(owner, value.tokens),
      p_links: links.map(linkToRow),
      p_clear_pending: options?.clearPendingOrgRequest === true,
    })) as {
      result?: string;
      shared?: boolean;
      row?: ConnectionRow;
      replaced?: DiscardedRow | null;
    } | null;

    if (data?.result === "conflict") return { result: "conflict" };
    if (data?.result === "superseded") return { result: "superseded", shared: data.shared === true };
    if (data?.result !== "ok" || data.row?.connection_id !== connectionId) unavailable();

    return {
      result: "ok",
      authorization: authorizationFromRow(data.row),
      replaced: data.replaced ? discardedFromRow(owner, data.replaced) : null,
    };
  },

  async rotateTokens(owner, expected, tokens) {
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .update({
        ciphertext: sealGithubTokens(owner, tokens),
        generation: expected.generation + 1,
      })
      .eq("owner_id", owner)
      .eq("kind", "app")
      .eq("connection_id", expected.connectionId)
      .eq("generation", expected.generation)
      .select(ROW_COLUMNS)
      .maybeSingle<ConnectionRow>();

    if (error) unavailable();

    return data ? authorizationFromRow(data) : null;
  },

  async setPendingOrgRequest(owner, at) {
    ownerContext(owner, APP_FIELD);
    const { error } = await supabaseAdmin
      .from(TABLE)
      .update({ pending_org_request_at: at })
      .eq("owner_id", owner)
      .eq("kind", "app");

    if (error) unavailable();
  },

  async unlink(owner, installationId) {
    ownerContext(owner, APP_FIELD);

    return (
      (await call("github_unlink_installation", {
        p_owner: owner,
        p_installation: installationId,
      })) === true
    );
  },

  async disconnectAll(owner) {
    ownerContext(owner, APP_FIELD);
    const data = (await call("github_disconnect_all", { p_owner: owner })) as
      | (DiscardedRow & { kind: "pat" | "app" })
      | null;

    if (!data) return null;

    return data.kind === "app"
      ? { kind: "app", ...discardedFromRow(owner, data) }
      : { kind: "pat" };
  },

  async dropConnection(owner, expected) {
    ownerContext(owner, APP_FIELD);

    return (
      (await call("github_drop_connection", {
        p_owner: owner,
        p_connection_id: expected.connectionId,
        p_generation: expected.generation,
      })) === true
    );
  },

  async setStatusForInstallation(installationId, status, only) {
    await call("github_set_installation_status", {
      p_installation: installationId,
      p_status: status,
      p_only: only,
    });
  },

  async setRepoCountForInstallation(installationId, repoSelection, repoCount) {
    await call("github_set_installation_repos", {
      p_installation: installationId,
      p_repo_selection: repoSelection,
      p_repo_count: repoCount,
    });
  },

  async revocation(githubUserId) {
    const data = (await call("github_revocation_state", { p_github_user_id: githubUserId })) as {
      serial: number;
      running: boolean;
    };

    return { serial: Number(data.serial), running: data.running };
  },

  async claimRevocation(githubUserId) {
    // Anything but a clear "nobody" keeps the grant.
    return (await call("github_claim_revocation", { p_github_user_id: githubUserId })) !== false;
  },

  async endRevocation(githubUserId) {
    await call("github_end_revocation", { p_github_user_id: githubUserId });
  },

  async ownersForGithubUser(githubUserId) {
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .select("owner_id")
      .eq("kind", "app")
      .eq("github_user_id", githubUserId)
      .returns<{ owner_id: string }[]>();

    if (error) unavailable();

    return (data ?? []).map((row) => row.owner_id);
  },
};
