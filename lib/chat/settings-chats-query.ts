/**
 * Settings → Chats: one page of threads, filtered and sorted on the server.
 * Shared by the data function and the component; kept out of the "use server" module so the
 * constants and pure helpers can be imported and tested.
 */

export const SETTINGS_CHATS_PAGE_SIZE = 25;

export type SettingsChatsArchiveFilter = "all" | "active" | "archived";

export type SettingsChatsSortKey = "title" | "created_at" | "updated_at" | "feature";

export type SettingsChatsQuery = {
  /** Zero-based page index. */
  page: number;
  archive: SettingsChatsArchiveFilter;
  sortBy: SettingsChatsSortKey;
};

/** Column order per sort key. Dates run newest first; text runs A→Z with empty values last. */
export const SETTINGS_CHATS_ORDER: Record<
  SettingsChatsSortKey,
  { column: SettingsChatsSortKey; ascending: boolean }
> = {
  title: { column: "title", ascending: true },
  created_at: { column: "created_at", ascending: false },
  updated_at: { column: "updated_at", ascending: false },
  feature: { column: "feature", ascending: true },
};

/** Inclusive row range for PostgREST `.range(from, to)`. */
export function settingsChatsRange(page: number, pageSize = SETTINGS_CHATS_PAGE_SIZE) {
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 0;
  const from = safePage * pageSize;

  return { from, to: from + pageSize - 1 };
}

export function settingsChatsPageCount(total: number, pageSize = SETTINGS_CHATS_PAGE_SIZE) {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}

/** Last valid page index for `total` rows, so a page emptied by an archive or delete steps back. */
export function clampSettingsChatsPage(
  page: number,
  total: number,
  pageSize = SETTINGS_CHATS_PAGE_SIZE
) {
  return Math.min(Math.max(0, page), settingsChatsPageCount(total, pageSize) - 1);
}
