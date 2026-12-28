import type { ComponentType } from "react";

import { useState } from "react";
import { ThemeProvider } from "next-themes";
import { useRouter } from "next/navigation";
import { createRoot } from "react-dom/client";

import { BrowserLab } from "./browser-lab";

import { Providers } from "@/app/providers";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import { SidebarTrigger } from "@/components/third-party/ui/sidebar";

/**
 * Renders a sandbox route inside SessionShell's main sizing and overflow, with the real sidebar
 * trigger and control cluster. `router.replace` updates the URL and re-renders the route.
 */
export function renderSandboxPage(Route: ComponentType) {
  document.documentElement.classList.add("h-full", "overflow-hidden");
  document.body.classList.add("h-dvh", "max-w-dvw", "overflow-hidden");

  function Harness() {
    const router = useRouter();
    const [, setRoute] = useState(location.search);
    const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";

    router.replace = (url) => {
      history.replaceState(null, "", url);
      setRoute(location.search);
    };

    return (
      <BrowserLab>
        <ThemeProvider attribute="class" forcedTheme={theme}>
          <Providers>
            <ControlCluster />
          </Providers>
        </ThemeProvider>
        <main className="app-shell grow w-full overflow-hidden bg-transparent sm:bg-transparent-secondary h-full min-h-dvh">
          <div className="absolute top-0 left-0 z-30 flex h-14 w-20 items-center pl-4 md:top-4 md:h-auto">
            <SidebarTrigger />
          </div>
          <Route />
        </main>
      </BrowserLab>
    );
  }

  createRoot(document.getElementById("root")!).render(<Harness />);
}
