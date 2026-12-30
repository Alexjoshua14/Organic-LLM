import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";
import * as clerk from "@clerk/nextjs";
import * as navigation from "next/navigation";
import * as settingsPersistence from "@/data/supabase/user-settings";

import { SettingsOverlay } from "@/components/settings/SettingsOverlay";
import {
  CAPTION_CLOSE_GRACE_MS,
  CAPTION_HANDOFF_MS,
  CAPTION_INTENTIONAL_HOVER_MS,
} from "@/components/settings/caption-tip-timing";
import { KnowledgeCacheProvider } from "@/hooks/use-knowledge-cache";
import { ThrottledThemeProvider } from "@/lib/theme/ThrottledThemeProvider";
import * as userSettings from "@/lib/user-settings";
import { defaultUserSettings, type UserSettings } from "@/lib/schemas/userSettings";
import {
  connectOnboardingStore,
  getOnboardingSnapshot,
  resetOnboardingStoreForTests,
} from "@/lib/onboarding/onboarding-store";
import * as isAdminHook from "@/hooks/use-is-admin";
import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";

let pathname: string;
let restoreClerk: () => void;
let restoreNavigation: () => void;
let restorePersistence: () => void;
let restoreSettings: () => void;
let restoreIsAdmin: () => void;
let settings: UserSettings;
const persist = mock(async () => {});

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
  jest.useFakeTimers();
  connectOnboardingStore("quick-settings-user", {
    local: memoryStorage(),
    session: memoryStorage(),
    target: null,
  });
  pathname = "/chat";
  settings = defaultUserSettings();
  restoreSettings = mockModulePreservingReal("@/lib/user-settings", userSettings, {
    getSettings: () => settings,
    setSettings: (partial) => (settings = { ...settings, ...partial }),
  });
  persist.mockClear();
  restoreIsAdmin = mockModulePreservingReal("@/hooks/use-is-admin", isAdminHook, {
    useIsAdmin: () => false,
  });
  restoreClerk = mockModulePreservingReal("@clerk/nextjs", clerk, {
    useAuth: (() => ({ userId: "quick-settings-user", isLoaded: true })) as never,
    useUser: (() => ({ user: null })) as never,
    SignedIn: (({ children }: { children: ReactNode }) => <>{children}</>) as never,
    SignOutButton: (({ children }: { children: ReactNode }) => <>{children}</>) as never,
  });
  restoreNavigation = mockModulePreservingReal("next/navigation", navigation, {
    usePathname: () => pathname,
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
  jest.useRealTimers();
});

async function openSettings() {
  let view!: ReturnType<typeof render>;
  const onOpenChange = mock(() => {});
  await act(async () => {
    view = render(
      <KnowledgeCacheProvider>
        <ThrottledThemeProvider>
          <SettingsOverlay open onOpenChange={onOpenChange} />
        </ThrottledThemeProvider>
      </KnowledgeCacheProvider>
    );
  });
  return { ...view, onOpenChange };
}

async function advance(ms: number) {
  await act(async () => jest.advanceTimersByTime(ms));
}

function pointer(target: Element, type: string, pointerType = "mouse") {
  if (type === "pointerenter") {
    fireEvent.pointerEnter(target, { pointerType });
    return;
  }
  if (type === "pointerleave") {
    fireEvent.pointerLeave(target, { pointerType });
    return;
  }
  const event =
    typeof PointerEvent === "function"
      ? new PointerEvent(type, { bubbles: true, cancelable: true, pointerType })
      : Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerType });
  fireEvent(target, event);
}

const coalescenceCaption = "Unlock Organic’s full potential by connecting its features.";

test("captions are hidden initially, including Theme, and every feature label can reveal its caption", async () => {
  const view = await openSettings();
  const captions = [
    ["Theme", "System / Light / Dark"],
    ["Lightweight Mode", "Use simpler agent animations to reduce rendering work."],
    ["Coalescence Mode", coalescenceCaption],
    ["Context effort (beta)", /When on, Arcadia shows a slider/],
    ["Feature tips", /A short pointer the first time you reach a feature/],
    ["Auto-resume after usage limits", /When a usage limit pauses a send, wait until it lifts/],
    [
      "Arcadia multiagent",
      "When on, Arcadia opens in multiagent by default. Turn off for ordinary chat; you can still open Multiagent per thread.",
    ],
  ] as const;

  for (const [label, caption] of captions) {
    expect(view.queryByText(caption)).toBeNull();
    const trigger = view.getByRole("button", { name: `About ${label}` });
    await act(async () => fireEvent.click(trigger));
    expect(view.getByText(caption)).toBeTruthy();
    await act(async () => fireEvent.click(trigger));
    expect(view.queryByText(caption)).toBeNull();
    // Let the old caption finish its exit before opening the next dismissable layer.
    await advance(250);
  }
  expect(view.queryByRole("button", { name: "About Ergon background" })).toBeNull();
  expect(view.queryByRole("button", { name: "About Arcadia preview (experimental)" })).toBeNull();
  expect(
    view.queryByRole("button", { name: "About Knowledge capsule titles (experimental)" })
  ).toBeNull();
  expect(view.queryByRole("button", { name: "About Tips & coachmarks" })).toBeNull();
  expect(view.getByRole("button", { name: "Sign out" }).closest("footer")).toBeTruthy();
  expect(view.getByRole("link", { name: /App version/ }).getAttribute("href")).toBe(
    "/release-notes"
  );
  expect(persist).not.toHaveBeenCalled();
});

test("Feature tips switches tips off and on in the onboarding store", async () => {
  const view = await openSettings();
  const toggle = view.getByRole("switch", { name: "Feature tips" });

  expect(getOnboardingSnapshot().state.tipsEnabled).toBe(true);
  await act(async () => fireEvent.click(toggle));
  expect(getOnboardingSnapshot().state.tipsEnabled).toBe(false);
  await act(async () => fireEvent.click(toggle));
  expect(getOnboardingSnapshot().state.tipsEnabled).toBe(true);
  // Onboarding state is not a synced user setting.
  expect(persist).not.toHaveBeenCalled();
});

test("Auto-resume after usage limits defaults off and saves through the existing switch", async () => {
  const view = await openSettings();
  const toggle = view.getByRole("switch", { name: "Auto-resume after usage limits" });

  expect(settings.autoResumeSpendLimits).toBe(false);
  expect((toggle as HTMLInputElement).checked).toBe(false);
  await act(async () => fireEvent.click(toggle));
  expect(settings.autoResumeSpendLimits).toBe(true);
  expect(persist).toHaveBeenCalledWith("quick-settings-user", settings);
});

test("Lightweight Mode saves through the existing switch and settings path", async () => {
  const view = await openSettings();
  const toggle = view.getByRole("switch", { name: "Lightweight Mode" });
  expect(settings.lightweightMode).toBe(false);
  await act(async () => fireEvent.click(toggle));
  expect(settings.lightweightMode).toBe(true);
  expect(persist).toHaveBeenCalledWith("quick-settings-user", settings);
  expect((toggle as HTMLInputElement).checked).toBe(true);
});

test("Arcadia multiagent defaults on and saves the per-user preference", async () => {
  const view = await openSettings();
  const toggle = view.getByRole("switch", { name: "Arcadia multiagent" });
  expect(settings.arcadiaMultiagentDefault).toBe(true);
  expect((toggle as HTMLInputElement).checked).toBe(true);
  await act(async () => fireEvent.click(toggle));
  expect(settings.arcadiaMultiagentDefault).toBe(false);
  expect(persist).toHaveBeenCalledWith("quick-settings-user", settings);
});

test("hover waits for an intentional pause before opening a caption", async () => {
  const view = await openSettings();
  const trigger = view.getByRole("button", { name: "About Coalescence Mode" });
  const focused = document.activeElement;

  await act(async () => pointer(trigger, "pointerenter"));
  await advance(CAPTION_INTENTIONAL_HOVER_MS - 1);
  expect(view.queryByText(coalescenceCaption)).toBeNull();
  await advance(1);
  const caption = view.getByRole("dialog", { name: "About Coalescence Mode" });
  expect(document.activeElement).toBe(focused);
  await act(async () => pointer(trigger, "pointerleave"));
  await advance(CAPTION_CLOSE_GRACE_MS - 1);
  await act(async () => pointer(caption, "pointerenter"));
  await advance(500);
  expect(view.getByText(coalescenceCaption)).toBeTruthy();
  await act(async () => pointer(caption, "pointerleave"));
  await advance(CAPTION_CLOSE_GRACE_MS + 20);
  expect(view.queryByText(coalescenceCaption)).toBeNull();
  expect(document.activeElement).toBe(focused);
});

test("sibling hover uses a warm handoff and never shows two captions at once", async () => {
  const view = await openSettings();
  const coalescence = view.getByRole("button", { name: "About Coalescence Mode" });
  const tips = view.getByRole("button", { name: "About Feature tips" });

  await act(async () => pointer(coalescence, "pointerenter"));
  await advance(CAPTION_INTENTIONAL_HOVER_MS);
  expect(view.getByText(coalescenceCaption)).toBeTruthy();

  await act(async () => {
    pointer(coalescence, "pointerleave");
    pointer(tips, "pointerenter");
  });
  await advance(CAPTION_HANDOFF_MS);
  expect(view.queryByText(coalescenceCaption)).toBeNull();
  expect(
    view.getByText(/A short pointer the first time you reach a feature/)
  ).toBeTruthy();
  // Sheet itself is a dialog; only one About-* caption tip should be open.
  expect(view.getAllByRole("dialog", { name: /^About / })).toHaveLength(1);
});

test("touch opens a pinned caption without toggling; outside interaction dismisses it and the switch still saves", async () => {
  const view = await openSettings();
  const trigger = view.getByRole("button", { name: "About Coalescence Mode" });
  const initialValue = settings.coalescenceMode;
  await act(async () => {
    pointer(trigger, "pointerenter", "touch");
    pointer(trigger, "pointerdown", "touch");
    trigger.focus();
  });
  expect(view.queryByText(coalescenceCaption)).toBeNull();
  await act(async () => fireEvent.click(trigger));
  await act(async () => pointer(trigger, "pointerleave", "touch"));
  await advance(200);
  expect(view.getByText(coalescenceCaption)).toBeTruthy();
  expect(settings.coalescenceMode).toBe(initialValue);
  expect(persist).not.toHaveBeenCalled();

  const toggle = view.getByRole("switch", { name: "Coalescence Mode" });
  await act(async () => {
    pointer(toggle, "pointerdown");
    fireEvent.click(toggle);
  });
  expect(view.queryByText(coalescenceCaption)).toBeNull();
  expect(settings.coalescenceMode).toBe(!initialValue);
  expect(persist).toHaveBeenCalledWith("quick-settings-user", settings);
});

test("keyboard focus reveals the caption and Escape closes it without closing the sheet", async () => {
  const view = await openSettings();
  const trigger = view.getByRole("button", { name: "About Coalescence Mode" });
  await act(async () => trigger.focus());
  expect(view.getByText(coalescenceCaption)).toBeTruthy();
  expect(
    view.getByRole("button", { name: "About Coalescence Mode", description: coalescenceCaption })
  ).toBe(trigger);
  await act(async () => fireEvent.keyDown(trigger, { key: "Escape" }));
  expect(view.queryByText(coalescenceCaption)).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(view.onOpenChange).not.toHaveBeenCalled();
});

test("Ergon's route-specific option retains its caption and setting", async () => {
  pathname = "/ergon/tasks";
  const view = await openSettings();
  await act(async () =>
    fireEvent.click(view.getByRole("button", { name: "About Ergon background" }))
  );
  expect(view.getByText("Animated liquid chrome behind the task list.")).toBeTruthy();
  const initialValue = settings.ergonLiquidChrome;
  await act(async () =>
    fireEvent.click(view.getByRole("switch", { name: "Ergon liquid chrome background" }))
  );
  expect(settings.ergonLiquidChrome).toBe(!initialValue);
});
