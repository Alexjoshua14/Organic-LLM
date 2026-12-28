import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import * as clerk from "@clerk/nextjs";
import * as navigation from "next/navigation";
import * as settingsPersistence from "@/data/supabase/user-settings";

import { SettingsOverlay } from "@/components/settings/SettingsOverlay";
import { KnowledgeCacheProvider } from "@/hooks/use-knowledge-cache";
import { ThrottledThemeProvider } from "@/lib/theme/ThrottledThemeProvider";
import * as userSettings from "@/lib/user-settings";
import { defaultUserSettings, type UserSettings } from "@/lib/schemas/userSettings";
import {
  connectOnboardingStore,
  resetOnboardingStoreForTests,
} from "@/lib/onboarding/onboarding-store";
import * as isAdminHook from "@/hooks/use-is-admin";
import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";

let isAdmin: boolean | null;
let restoreClerk: () => void;
let restoreNavigation: () => void;
let restorePersistence: () => void;
let restoreSettings: () => void;
let restoreIsAdmin: () => void;
let settings: UserSettings;
let originalFetch: typeof fetch;
const persist = mock(async () => {});
const fetchMock = mock(
  async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
);

function memoryStorage(): Storage {
  const map = new Map<string, string>();

  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  };
}

beforeEach(() => {
  connectOnboardingStore("quick-settings-release-user", {
    local: memoryStorage(),
    session: memoryStorage(),
    target: null,
  });
  isAdmin = false;
  settings = defaultUserSettings();
  restoreSettings = mockModulePreservingReal("@/lib/user-settings", userSettings, {
    getSettings: () => settings,
    setSettings: (partial) => (settings = { ...settings, ...partial }),
  });
  persist.mockClear();
  fetchMock.mockClear();
  originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  restoreIsAdmin = mockModulePreservingReal("@/hooks/use-is-admin", isAdminHook, {
    useIsAdmin: () => isAdmin,
  });
  restoreClerk = mockModulePreservingReal("@clerk/nextjs", clerk, {
    useAuth: (() => ({ userId: "quick-settings-release-user", isLoaded: true })) as never,
    useUser: (() => ({ user: null })) as never,
    SignedIn: (({ children }: { children: ReactNode }) => <>{children}</>) as never,
    SignOutButton: (({ children }: { children: ReactNode }) => <>{children}</>) as never,
  });
  restoreNavigation = mockModulePreservingReal("next/navigation", navigation, {
    usePathname: () => "/chat",
  });
  restorePersistence = mockModulePreservingReal(
    "@/data/supabase/user-settings",
    settingsPersistence,
    { persistUserSettingsToSupabase: persist as never }
  );
});

afterEach(() => {
  cleanup();
  resetOnboardingStoreForTests();
  restoreClerk();
  restoreNavigation();
  restorePersistence();
  restoreSettings();
  restoreIsAdmin();
  globalThis.fetch = originalFetch;
});

async function openSettings(onOpenChange: (open: boolean) => void = mock(() => {})) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <KnowledgeCacheProvider>
        <ThrottledThemeProvider>
          <SettingsOverlay open onOpenChange={onOpenChange} />
        </ThrottledThemeProvider>
      </KnowledgeCacheProvider>
    );
  });
  return view;
}

function briefResponse() {
  return new Response(
    JSON.stringify({
      buildId: "",
      version: "0.29.0",
      versionLabel: "v0.29.0",
      sha: "abcdef12",
      isPreview: true,
      manifestAvailable: true,
      deployedAt: null,
      prs: [
        {
          number: 206,
          title: "Rabbit Hole composer docking",
          sha: "deadbeef",
          description: "Dock the composer outside article scroll.",
          path: "/rabbitholes",
          prUrl: "https://github.com/Alexjoshua14/Organic-LLM/pull/206",
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

test("non-admins keep the public release notes link on the version tag", async () => {
  const view = await openSettings();
  expect(view.getByRole("link", { name: /App version/ }).getAttribute("href")).toBe(
    "/release-notes"
  );
});

test("admins open the running preview brief from the version tag", async () => {
  isAdmin = true;
  fetchMock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          buildId: "",
          version: "0.29.0",
          versionLabel: "v0.29.0",
          sha: "abcdef12",
          isPreview: true,
          manifestAvailable: true,
          deployedAt: "2026-12-13T08:00:00.000Z",
          prs: [
            {
              number: 206,
              title: "Rabbit Hole composer docking",
              sha: "deadbeef",
              description: "Dock the composer outside article scroll.",
              path: "/rabbitholes",
              prUrl: "https://github.com/Alexjoshua14/Organic-LLM/pull/206",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );

  const view = await openSettings();
  expect(view.queryByRole("link", { name: /App version/ })).toBeNull();
  await act(async () => fireEvent.click(view.getByRole("button", { name: /App version/ })));
  expect(fetchMock).toHaveBeenCalled();
  expect(await view.findByRole("heading", { name: "v0.29.0" }, { timeout: 2000 })).toBeTruthy();
  expect(
    await view.findByRole("heading", { name: "Rabbit Hole composer docking" }, { timeout: 2000 })
  ).toBeTruthy();
  expect(view.getByRole("link", { name: /Open rabbitholes/i })).toBeTruthy();
  expect(view.getByRole("link", { name: "Public release notes" }).getAttribute("href")).toBe(
    "/release-notes"
  );
});

test("admins see a graceful empty brief when the manifest is missing", async () => {
  isAdmin = true;
  fetchMock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          buildId: "",
          version: "0.29.0",
          versionLabel: "v0.29.0",
          sha: "abcdef12",
          isPreview: true,
          manifestAvailable: false,
          deployedAt: null,
          prs: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );

  const view = await openSettings();
  await act(async () => fireEvent.click(view.getByRole("button", { name: /App version/ })));
  expect(await view.findByText(/Preview details are unavailable/i, {}, { timeout: 2000 })).toBeTruthy();
  expect(view.getByRole("link", { name: "Public release notes" })).toBeTruthy();
});

test("Escape closes the brief and returns focus to the version button", async () => {
  isAdmin = true;
  fetchMock.mockImplementation(async () => briefResponse());

  const view = await openSettings();
  const versionButton = view.getByRole("button", { name: /App version/ });

  versionButton.focus();
  await act(async () => fireEvent.click(versionButton));
  await view.findByRole("heading", { name: "v0.29.0" }, { timeout: 2000 });

  await act(async () => {
    fireEvent.keyDown(view.getByRole("dialog", { name: "v0.29.0" }), { key: "Escape" });
  });

  await waitFor(() => expect(view.queryByRole("dialog", { name: "v0.29.0" })).toBeNull());
  await waitFor(() => expect(document.activeElement === versionButton).toBe(true));
});

test("internal brief links dismiss the Quick Settings sheet too", async () => {
  isAdmin = true;
  fetchMock.mockImplementation(async () => briefResponse());

  const onOpenChange = mock((_open: boolean) => {});
  const view = await openSettings(onOpenChange);

  await act(async () => fireEvent.click(view.getByRole("button", { name: /App version/ })));
  await view.findByRole("heading", { name: "Rabbit Hole composer docking" }, { timeout: 2000 });

  await act(async () => fireEvent.click(view.getByRole("link", { name: /Open rabbitholes/i })));
  expect(onOpenChange).toHaveBeenCalledWith(false);

  onOpenChange.mockClear();
  await act(async () => fireEvent.click(view.getByRole("button", { name: /App version/ })));
  await act(async () =>
    fireEvent.click(await view.findByRole("link", { name: "Public release notes" }))
  );
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
