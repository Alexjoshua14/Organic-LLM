import { z } from "zod";
import { ThemeProvider } from "next-themes";
import { Providers } from "@/app/providers";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useRouter } from "next/navigation";

import { BrowserLab } from "./browser-lab";

import SandboxPlatformPage from "@/app/sandbox/platform/page";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import { SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { SANDBOX_SCENARIO_REGISTRY } from "@/lib/sandbox/scenarios";

// Only the server boundary is synthetic. Keep the scenario renderers, shell and composer.
for (const scenario of SANDBOX_SCENARIO_REGISTRY) {
  scenario.run = async (input) => {
    const trace = { rawInput: input, modelOrFunction: scenario.label, latencyMs: 1 };

    if (z.object({ text: z.literal("reject run") }).safeParse(input).success) throw new Error("Example pipeline failure");
    if (scenario.id === "rabbit-hole-title") return { title: "Life in a tide pool", trace };
    if (scenario.id === "rabbit-hole-refine")
      return { refinedQuestion: "How does measurement change a quantum state?", trace };

    return {
      branches: [
        { id: "trust", label: "Distributed trust", shortDescription: "How can independent participants agree on a shared history without a central authority?" },
        { id: "networks", label: "Federated networks", shortDescription: "How do these networks coordinate?" },
      ],
      trace,
    };
  };
}

document.documentElement.classList.add("h-full", "overflow-hidden");
document.body.classList.add("h-dvh", "max-w-dvw", "overflow-hidden");

function Harness() {
  const router = useRouter();
  const [, setRoute] = useState(location.search);

  router.replace = (url) => {
    history.replaceState(null, "", url);
    setRoute(location.search);
  };

  // Preserve SessionShell's main sizing and overflow around the actual route and Page.
  return (
    <BrowserLab>
      <ThemeProvider attribute="class" forcedTheme={document.documentElement.classList.contains("dark") ? "dark" : "light"}><Providers><ControlCluster /></Providers></ThemeProvider>
      <main className="app-shell grow w-full overflow-hidden bg-transparent sm:bg-transparent-secondary h-full min-h-dvh">
        <div className="absolute top-0 left-0 z-30 flex h-14 w-20 items-center pl-4 md:top-4 md:h-auto">
          <SidebarTrigger />
        </div>
        <SandboxPlatformPage />
      </main>
    </BrowserLab>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
