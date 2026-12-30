/**
 * User settings: always cached in localStorage for fast reads/writes.
 * Supabase grabbers (in data/supabase/user-settings) can be wired to sync when backend is set up.
 */

import {
  UserSettingsSchema,
  defaultUserSettings,
  type UserSettings,
} from "@/lib/schemas/userSettings";
import {
  defaultUserConnectorsProfile,
  normalizeUserConnectorsProfile,
  type UserConnectorsProfile,
  type UserConnectorsProfileInput,
} from "@/lib/schemas/user-connectors";
import { writeErgonLiquidChromeCookie } from "@/lib/ergon/liquid-chrome-cookie";
import {
  readArcadiaMultiagentDefaultCookie,
  writeSettingsCookie,
} from "@/lib/core-input/settings-cookie";

const USER_SETTINGS_STORAGE_KEY = "organic-llm-user-settings";
const LEGACY_FONT_KEY = "organic-llm-font";

function safeParse(stored: string | null): UserSettings {
  if (!stored) return defaultUserSettings();
  try {
    const parsed = JSON.parse(stored);

    return UserSettingsSchema.parse(parsed);
  } catch {
    return defaultUserSettings();
  }
}

/** One-time migration from legacy organic-llm-font key into unified settings. */
function migrateFromLegacy(): UserSettings {
  if (typeof localStorage === "undefined") return defaultUserSettings();
  const legacy = localStorage.getItem(LEGACY_FONT_KEY);

  if (!legacy) return defaultUserSettings();
  const settings = { ...defaultUserSettings(), fontId: legacy };

  localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  localStorage.removeItem(LEGACY_FONT_KEY);

  return settings;
}

/** Read settings from localStorage (always used as cache). */
export function getSettings(): UserSettings {
  if (typeof window === "undefined" || typeof localStorage === "undefined")
    return defaultUserSettings();
  const stored = localStorage.getItem(USER_SETTINGS_STORAGE_KEY);

  if (!stored) return migrateFromLegacy();

  return safeParse(stored);
}

/** Current font id from settings (convenience). */
export function getFontId(): string {
  return getSettings().fontId;
}

/**
 * Write settings to localStorage (always).
 * When Supabase is set up: call persistUserSettingsToSupabase(clerkUserId, getSettings()) after this (e.g. in the same handler).
 * On app load / after login: call fetchUserSettingsFromSupabase(clerkUserId) and if non-null, setSettings(remote) to hydrate cache.
 */
export function setSettings(partial: Partial<UserSettings>): UserSettings {
  if (typeof window === "undefined" || typeof localStorage === "undefined")
    return defaultUserSettings();
  const current = getSettings();
  const next = { ...current, ...partial };

  localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(next));

  if (partial.ergonLiquidChrome !== undefined) {
    writeErgonLiquidChromeCookie(partial.ergonLiquidChrome);
  }

  writeSettingsCookie({
    experimentalContextEffort: next.experimentalContextEffort,
    experimentalArcadiaMarkdownPreview: next.experimentalArcadiaMarkdownPreview,
    experimentalThreadTuning: next.experimentalThreadTuning,
    arcadiaMultiagentDefaultOff: !next.arcadiaMultiagentDefault,
    classicArcadiaComposer: next.classicArcadiaComposer,
  });

  // Notify listeners in the same tab (storage event doesn't fire in the same document).
  window.dispatchEvent(new Event("organic-llm-settings"));

  return next;
}

/**
 * One-time migration: a default turned off before the cookie mirrored it reads as on server-side.
 * Repair the mirror from localStorage so the next new Arcadia thread opens the way the user chose.
 */
export function backfillArcadiaMultiagentDefaultCookie(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  const preference = getSettings().arcadiaMultiagentDefault;

  if (readArcadiaMultiagentDefaultCookie() === preference) return;
  writeSettingsCookie({ arcadiaMultiagentDefaultOff: !preference });
}

/** Read the user's private connectors & personal dossier from local settings. */
export function getUserConnectors(): UserConnectorsProfile {
  return getSettings().connectors ?? defaultUserConnectorsProfile();
}

/** Update and normalize the user's private connectors & personal dossier in local settings. */
export function setUserConnectors(
  partial: Partial<UserConnectorsProfileInput>
): UserConnectorsProfile {
  const current = getUserConnectors();
  const next = normalizeUserConnectorsProfile(
    {
      ...partial,
      updatedAt: partial.updatedAt ?? new Date().toISOString(),
    },
    current
  );

  setSettings({ connectors: next });

  return next;
}

/** Storage key for code that needs it (e.g. migration or debugging). */
export { USER_SETTINGS_STORAGE_KEY };
