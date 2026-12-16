import "server-only";

import type { GithubUserTokens } from "@/lib/github/app/api";
import type {
  GithubAppAuthorization,
  GithubConnectionStore,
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
  account_login: string;
  account_type: "User" | "Organization";
  status: GithubInstallationStatus;
  repo_selection: "all" | "selected" | null;
  repo_count: number | null;
  linked_at: string;
};

const LINK_COLUMNS =
  "installation_id,account_login,account_type,status,repo_selection,repo_count,linked_at";

function linkFromRow(row: LinkRow): GithubInstallationLink {
  return {
    installationId: Number(row.installation_id),
    accountLogin: row.account_login,
    accountType: row.account_type,
    status: row.status,
    repoSelection: row.repo_selection,
    repoCount: row.repo_count,
    linkedAt: row.linked_at,
  };
}

function authorizationFromRow(row: ConnectionRow): GithubAppAuthorization {
  const connection = connectionFromRow(row);

  if (connection?.kind !== "app") unavailable();

  return connection.authorization;
}

export const githubConnectionStore: GithubConnectionStore = {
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

  async saveAuthorization(owner, value) {
    const row = {
      owner_id: owner,
      ciphertext: sealGithubTokens(owner, value.tokens),
      kind: "app" as const,
      created_at: new Date().toISOString(),
      github_user_id: value.githubUserId,
      login: value.login,
      connection_id: randomUUID(),
      generation: 0,
      pending_org_request_at: null,
    };
    // Upsert replaces a legacy token row, which is the "purge on reconnect".
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .upsert(row, { onConflict: "owner_id" })
      .select(ROW_COLUMNS)
      .single<ConnectionRow>();

    if (error || data?.connection_id !== row.connection_id) unavailable();

    return authorizationFromRow(data);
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

  async removeConnection(owner) {
    ownerContext(owner, APP_FIELD);
    const { error } = await supabaseAdmin.from(TABLE).delete().eq("owner_id", owner);

    if (error) unavailable();
    const readBack = await supabaseAdmin
      .from(TABLE)
      .select("owner_id")
      .eq("owner_id", owner)
      .maybeSingle();

    if (readBack.error || readBack.data) unavailable();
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

  async saveLinks(owner, links) {
    ownerContext(owner, APP_FIELD);
    if (!links.length) return;
    const { error } = await supabaseAdmin.from(LINKS).upsert(
      links.map((link) => ({
        owner_id: owner,
        installation_id: link.installationId,
        account_login: link.accountLogin,
        account_type: link.accountType,
        status: link.status,
        repo_selection: link.repoSelection,
        repo_count: link.repoCount,
        linked_at: link.linkedAt,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: "owner_id,installation_id" }
    );

    if (error) unavailable();
  },

  async removeLinks(owner) {
    ownerContext(owner, APP_FIELD);
    const { error } = await supabaseAdmin.from(LINKS).delete().eq("owner_id", owner);

    if (error) unavailable();
  },

  async setStatusForInstallation(installationId, status, only) {
    let query = supabaseAdmin
      .from(LINKS)
      .update({ status, updated_at: new Date().toISOString() })
      .eq("installation_id", installationId);

    if (only?.length) query = query.in("status", only);
    const { error } = await query;

    if (error) unavailable();
  },

  async setRepoCountForInstallation(installationId, repoSelection, repoCount) {
    const { error } = await supabaseAdmin
      .from(LINKS)
      .update({
        repo_selection: repoSelection,
        repo_count: repoCount,
        updated_at: new Date().toISOString(),
      })
      .eq("installation_id", installationId);

    if (error) unavailable();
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
