import "server-only";

import { isProfileUuid } from "@/lib/connectors/repo-utils";
import { openFromStorage, sealForStorage } from "@/lib/crypto/stored-payload";
import { githubConnection, type GithubConnection } from "@/lib/github/connection";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const TABLE = "github_connections";

function unavailable(): never {
  throw new Error("GitHub connection storage unavailable");
}

function ownerContext(owner: string) {
  if (!isProfileUuid(owner)) unavailable();

  return {
    userId: owner,
    threadId: "github-connection",
    fieldName: "github_connection.payload",
  } as const;
}

// The development plaintext fallback for messages must never apply to credentials.
export function sealGithubConnection(
  owner: string,
  connection: GithubConnection,
  encrypt?: Parameters<typeof sealForStorage>[2]
) {
  const valid = githubConnection.safeParse(connection);

  if (!valid.success) unavailable();
  const sealed = sealForStorage(JSON.stringify(valid.data), ownerContext(owner), encrypt);

  if (!sealed.startsWith("enc:")) unavailable();

  return sealed;
}

export function openGithubConnection(owner: string, ciphertext: string) {
  if (!ciphertext.startsWith("enc:")) unavailable();
  const raw = openFromStorage(ciphertext, ownerContext(owner));

  if (!raw) unavailable();

  try {
    const value = githubConnection.safeParse(JSON.parse(raw));

    if (value.success) return value.data;
  } catch {
    // JSON errors may quote the plaintext.
  }

  return unavailable();
}

export const githubConnectionStore = {
  async get(owner: string): Promise<GithubConnection | null> {
    ownerContext(owner);
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .select("ciphertext")
      .eq("owner_id", owner)
      .maybeSingle();

    if (error) unavailable();

    return data ? openGithubConnection(owner, data.ciphertext) : null;
  },

  async save(owner: string, value: GithubConnection): Promise<GithubConnection> {
    const ciphertext = sealGithubConnection(owner, value);
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .upsert({ owner_id: owner, ciphertext }, { onConflict: "owner_id" })
      .select("owner_id,ciphertext")
      .single();

    if (error || data?.owner_id !== owner || data.ciphertext !== ciphertext) unavailable();

    return openGithubConnection(owner, data.ciphertext);
  },

  async remove(owner: string): Promise<void> {
    ownerContext(owner);
    const { error } = await supabaseAdmin.from(TABLE).delete().eq("owner_id", owner);

    if (error) unavailable();
    const readBack = await supabaseAdmin
      .from(TABLE)
      .select("owner_id")
      .eq("owner_id", owner)
      .maybeSingle();

    if (readBack.error || readBack.data) unavailable();
  },
};
