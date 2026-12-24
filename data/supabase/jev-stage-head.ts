import "server-only";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const table = "jev_stage_heads";

export async function getStageHead(ownerId: string) {
  const { data, error } = await supabaseAdmin
    .from(table)
    .select("version, ciphertext")
    .eq("owner_id", ownerId)
    .maybeSingle();

  // Only an absent row may bootstrap from the legacy Redis snapshot.
  if (error) throw new Error("Could not read Jev Stage storage");
  return data;
}

/** The primary key fences first writes. Every later write compares the version in SQL. */
export async function compareAndSaveStageHead(
  ownerId: string,
  expected: number,
  ciphertext: string
) {
  const row = { version: expected + 1, ciphertext };
  const query =
    expected === 0
      ? supabaseAdmin.from(table).insert({ ...row, owner_id: ownerId })
      : supabaseAdmin.from(table).update(row).eq("owner_id", ownerId).eq("version", expected);
  const { data, error } = await query.select("version").maybeSingle();

  if (error && error.code !== "23505") throw new Error("Could not save Jev Stage");
  return !error && data?.version === row.version;
}
