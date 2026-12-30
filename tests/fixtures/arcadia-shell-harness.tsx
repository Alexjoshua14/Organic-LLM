import { createRoot } from "react-dom/client";
import { ChartNoAxesColumn, CircleHelp, Settings2, SunMoon } from "lucide-react";

import { BrowserLab } from "./browser-lab";

import { readStudy } from "@/app/sandbox/prototypes/arcadia-shell/_lib/scenes";
import { glass } from "@/components/design-system/primitives";
import { SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { cn } from "@/lib/utils";

const { ArcadiaShellLab } = await import(
  "@/app/sandbox/prototypes/arcadia-shell/_components/arcadia-shell-lab"
);
const params = new URLSearchParams(window.location.search);
const initial = readStudy(params.get("layout"), params.get("scene"));

/**
 * Stands in for the app's floating header (app/session-shell.tsx and ControlCluster), which the
 * page sits under. Same geometry, no behavior: the real one brings settings and usage requests.
 */
function AppHeader() {
  return (
    <div data-app-header-stand-in>
      <div
        className={cn(
          glass(),
          "absolute left-0 top-0 z-30 flex h-14 w-20 items-center rounded-br-lg pl-4 md:hidden"
        )}
      >
        <SidebarTrigger />
      </div>
      <div className="absolute left-0 top-4 z-30 hidden pl-4 md:flex">
        <SidebarTrigger />
      </div>
      <div
        className={cn(
          glass(),
          "absolute right-0 top-0 z-30 flex h-14 items-center gap-inline-xs rounded-bl-lg px-inset-sm"
        )}
      >
        {[CircleHelp, ChartNoAxesColumn, Settings2, SunMoon].map((Icon, index) => (
          <span key={index} className="grid size-8 place-content-center">
            <Icon aria-hidden className="size-4" />
          </span>
        ))}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserLab>
    <AppHeader />
    <ArcadiaShellLab initial={initial} />
  </BrowserLab>
);
