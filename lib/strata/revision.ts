import type { StrataPage } from "@/lib/schemas/strata";

const highest = new Map<string, number>();

/** Shared by Stage and standalone. Store only a revision, never document contents. */
export function acceptStrataRevision(page: StrataPage, revision = page.revision) {
  if (revision === undefined || !Number.isSafeInteger(revision) || revision < 0) return false;
  const key = `strata:revision:${page.owner_id}:${page.id}`;
  let floor = highest.get(key) ?? 0;

  try {
    const stored = Number(globalThis.sessionStorage?.getItem(key));

    if (Number.isSafeInteger(stored)) floor = Math.max(stored, floor);
  } catch {
    // Storage restrictions still permit the in-memory session floor.
  }
  if (revision < floor) return false;
  highest.set(key, revision);
  try {
    globalThis.sessionStorage?.setItem(key, String(revision));
  } catch {
    // The in-memory floor remains active until a full reload.
  }

  return true;
}
