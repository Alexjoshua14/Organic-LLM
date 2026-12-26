import { describe, expect, test } from "bun:test";

import {
  clampSettingsChatsPage,
  SETTINGS_CHATS_ORDER,
  SETTINGS_CHATS_PAGE_SIZE,
  settingsChatsPageCount,
  settingsChatsRange,
} from "@/lib/chat/settings-chats-query";
import { isSettingsPageTab } from "@/config/settings-page";
import { LABS_TOGGLES } from "@/components/settings/labs-settings";

describe("Settings → Chats paging", () => {
  test("pages hold 25 threads", () => {
    expect(SETTINGS_CHATS_PAGE_SIZE).toBe(25);
  });

  test("range is inclusive and zero-based", () => {
    expect(settingsChatsRange(0)).toEqual({ from: 0, to: 24 });
    expect(settingsChatsRange(2)).toEqual({ from: 50, to: 74 });
  });

  test("invalid page indexes fall back to the first page", () => {
    expect(settingsChatsRange(-3)).toEqual({ from: 0, to: 24 });
    expect(settingsChatsRange(Number.NaN)).toEqual({ from: 0, to: 24 });
  });

  test("page count is at least one", () => {
    expect(settingsChatsPageCount(0)).toBe(1);
    expect(settingsChatsPageCount(25)).toBe(1);
    expect(settingsChatsPageCount(26)).toBe(2);
  });

  test("a page emptied by archiving its last thread steps back", () => {
    expect(clampSettingsChatsPage(2, 50)).toBe(1);
    expect(clampSettingsChatsPage(2, 51)).toBe(2);
    expect(clampSettingsChatsPage(4, 0)).toBe(0);
  });

  test("dates sort newest first, text A to Z", () => {
    expect(SETTINGS_CHATS_ORDER.updated_at.ascending).toBe(false);
    expect(SETTINGS_CHATS_ORDER.created_at.ascending).toBe(false);
    expect(SETTINGS_CHATS_ORDER.title.ascending).toBe(true);
    expect(SETTINGS_CHATS_ORDER.feature.ascending).toBe(true);
  });
});

describe("Labs tab", () => {
  test("deep link ?tab=labs is a known tab", () => {
    expect(isSettingsPageTab("labs")).toBe(true);
  });

  test("each toggle has a unique key and one short line", () => {
    const keys = LABS_TOGGLES.map((t) => t.key);

    expect(new Set(keys).size).toBe(keys.length);
    for (const toggle of LABS_TOGGLES) {
      expect(toggle.caption.length).toBeLessThanOrEqual(90);
      expect(toggle.caption.includes("\n")).toBe(false);
    }
  });
});
