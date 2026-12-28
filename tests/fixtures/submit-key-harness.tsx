import "./zod-first";

import { useState } from "react";
import { ThemeProvider } from "next-themes";
import { createRoot } from "react-dom/client";

import { BrowserLab } from "./browser-lab";

import { Providers } from "@/app/providers";
import { ComposerOnboardingLab } from "@/app/sandbox/prototypes/composer-onboarding/_components/composer-onboarding-lab";
import { AionLauncherProvider, useAionLauncher } from "@/components/aion-launcher/aion-launcher";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import { GuideShortcutsTab } from "@/components/onboarding/guide-shortcuts-tab";
import { SubmitKeySetting } from "@/components/settings/submit-key-setting";
import { SidebarTrigger } from "@/components/third-party/ui/sidebar";

/**
 * The send-key setting beside the Guide's shortcut list, with the app's real ⌘K listener, or
 * (`view=lab`) the Composer lessons lab under the real top-right controls. Synthetic, signed out.
 */
const lab = new URLSearchParams(location.search).get("view") === "lab";

function LauncherState() {
  return <output data-launcher="">{useAionLauncher().open ? "open" : "closed"}</output>;
}

function Settings() {
  const [escapes, setEscapes] = useState(0);

  return (
    <AionLauncherProvider>
      {/* Stands in for a dialog that closes on Esc. */}
      <div className="mx-auto max-w-3xl p-inset-lg" onKeyDown={(e) => e.key === "Escape" && setEscapes(escapes + 1)}>
        <SubmitKeySetting />
        <a className="mt-6 block w-fit" href="#next">
          Next control
        </a>
        <GuideShortcutsTab />
        <LauncherState />
        <output data-escapes="">{escapes}</output>
      </div>
    </AionLauncherProvider>
  );
}

function Lab() {
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";

  return (
    <BrowserLab>
      <ThemeProvider attribute="class" forcedTheme={theme}>
        <Providers>
          <ControlCluster />
        </Providers>
      </ThemeProvider>
      <main className="h-full w-full">
        <div className="absolute top-0 left-0 z-30 flex h-14 w-20 items-center pl-4 md:top-4 md:h-auto">
          <SidebarTrigger />
        </div>
        <ComposerOnboardingLab />
      </main>
    </BrowserLab>
  );
}

createRoot(document.getElementById("root")!).render(lab ? <Lab /> : <Settings />);
