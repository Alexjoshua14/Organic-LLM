import type { ReactNode } from "react";

import { chatContextValue } from "./browser-lab";
import { DESKTOP_SIDEBAR_TRIGGER_CLASS, PHONE_SIDEBAR_TRIGGER_CLASS } from "./shell-chrome";

import { glass } from "@/components/design-system/primitives";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import { SidebarProvider, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { cn } from "@/lib/utils";

/** SessionShell's fixed controls and page box, without its session, cookies and voice. */
export function ChatShell({
  children,
  sidebarOpen,
  sidebar,
}: {
  children: ReactNode;
  sidebarOpen: boolean;
  sidebar?: ReactNode;
}) {
  return (
    <ChatContext.Provider value={chatContextValue}>
      <TTSProvider>
        <SidebarProvider defaultOpen={sidebarOpen}>
          {sidebar ?? (sidebarOpen ? <div className="hidden w-64 shrink-0 md:block" /> : null)}
          <ControlCluster />
          <main className="app-shell grow w-full overflow-hidden bg-transparent h-full min-h-dvh">
            <div
              className={cn(glass(), PHONE_SIDEBAR_TRIGGER_CLASS)}
              data-mobile-nav-chrome="sidebar-trigger"
            >
              <SidebarTrigger />
            </div>
            <div className={DESKTOP_SIDEBAR_TRIGGER_CLASS}>
              <SidebarTrigger />
            </div>
            {children}
          </main>
        </SidebarProvider>
      </TTSProvider>
    </ChatContext.Provider>
  );
}
