import { afterEach, beforeEach, expect, test } from "bun:test";
import { cleanup, fireEvent, screen } from "@testing-library/react";

import * as clerk from "@clerk/nextjs";
import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";

// No session id, so admin visibility resolves to false without a network call.
mockModulePreservingReal("@clerk/nextjs", clerk, {
  useAuth: (() => ({ isLoaded: true, isSignedIn: true, userId: "user_send_key" })) as never,
});

import { AionLauncherProvider, useAionLauncher } from "@/components/aion-launcher/aion-launcher";
import { GuideShortcutsTab } from "@/components/onboarding/guide-shortcuts-tab";
import { SubmitKeySetting } from "@/components/settings/submit-key-setting";
import * as userSettings from "@/lib/user-settings";

const { getSettings, setSettings } = globalThis.__realUserSettings;
const realMatchMedia = window.matchMedia;
let restoreSettings: () => void;

beforeEach(() => {
  // Other files leave their own settings stub installed; these tests save for real.
  restoreSettings = mockModulePreservingReal(
    "@/lib/user-settings",
    userSettings,
    globalThis.__realUserSettings
  );
  setSettings({ submitBinding: undefined });
  // A desktop: the send key only exists with a keyboard.
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  setSettings({ submitBinding: undefined });
  window.matchMedia = realMatchMedia;
  restoreSettings();
});

function Launcher() {
  return <output data-testid="launcher">{useAionLauncher().open ? "open" : "closed"}</output>;
}

/** `fireEvent.click` leaves focus alone, as Safari does; keys then land on the page. */
function changeKeys() {
  setSettings({
    submitBinding: {
      kind: "custom",
      steps: [{ code: "KeyJ", key: "j", ctrl: true, alt: false, shift: false, meta: false }],
    },
  });
  render(
    <AionLauncherProvider>
      <SubmitKeySetting />
      <Launcher />
    </AionLauncherProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "Change keys" }));
}

function press(key: string, modifiers: KeyboardEventInit = { ctrlKey: true }) {
  fireEvent.keyDown(document.body, { key, code: `Key${key.toUpperCase()}`, ...modifiers });
}

test("records a sequence even when the keys never reach the recorder button", () => {
  changeKeys();
  expect(document.activeElement === screen.getByRole("button", { name: /^Recording/ })).toBe(true);
  press("x");
  press("s");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  const saved = getSettings().submitBinding;

  expect(saved?.kind === "custom" ? saved.steps.map((step) => step.code) : null).toEqual([
    "KeyX",
    "KeyS",
  ]);
});

test("⌘K is recorded while listening and opens the launcher again afterwards", () => {
  changeKeys();
  press("k");
  expect(screen.getByTestId("launcher").textContent).toBe("closed");
  expect(screen.getByText(/Jump to an idea/)).toBeTruthy();

  fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
  expect(screen.queryByRole("button", { name: /^Recording/ })).toBeNull();
  press("k");
  expect(screen.getByTestId("launcher").textContent).toBe("open");
});

test("the Guide shows the send key this person picked for Arcadia", () => {
  setSettings({ submitBinding: { kind: "preset", preset: "mod-enter" } });
  render(<GuideShortcutsTab />);

  const row = screen.getByText("Send in Arcadia").closest("li")!;

  expect(row.querySelector("[role=img]")?.getAttribute("aria-label")).toMatch(
    /^(Command|Control) Enter$/
  );
  expect(row.textContent).toContain("Enter adds a line. Change it in Settings → Chats");
});
