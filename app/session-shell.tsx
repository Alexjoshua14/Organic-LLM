import { cookies } from "next/headers";
import { ClerkProvider } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { Analytics } from "@vercel/analytics/next";

import { Providers } from "./providers";

import { ControlCluster } from "@/components/layout/countrol-cluster";
import { AppOnlyChrome } from "@/components/layout/app-only-chrome";
import { ThemeColorSync } from "@/components/layout/theme-color-sync";
import { SettingsCookieSync } from "@/components/layout/settings-cookie-sync";
import { SidebarProvider, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { getSidebarDefaultOpenFromCookieValue, SIDEBAR_COOKIE_NAME } from "@/lib/sidebar-cookie";
import { Sidebar } from "@/components/sidebar/sidebar";
import { AionLauncherProvider } from "@/components/aion-launcher/aion-launcher";
import { AionLauncherSurface } from "@/components/aion-launcher/launcher-surface";
import { ChatProvider } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { FontProvider } from "@/components/FontProvider";
import { OnboardingHost } from "@/components/onboarding/onboarding-host";
import { PerfHudGate } from "@/components/perf/perf-hud-gate";
import { PerfMetricsNotice } from "@/components/perf/metrics-notice";
import { VoiceLiveBarPageAnchor } from "@/components/voice/voice-live-bar-page-anchor";
import { PersonaSessionProvider } from "@/components/personas/persona-session-provider";
import { VoiceSessionProvider } from "@/components/voice/voice-session-provider";
import { glass } from "@/components/design-system/primitives";
import { GatewayVisibilityProvider } from "@/hooks/use-gateway-visibility";
import { resolveInitialGatewayVisibility } from "@/lib/admin/initial-gateway-visibility";
import { workspaceChromeHeight, workspaceChromeTop } from "@/lib/layout/nav-chrome";

/** Session-aware app tree stays in the root layout, preserving voice across navigation. */
export async function SessionShell({ children }: { children: React.ReactNode }) {
  const [cookieStore, { userId }] = await Promise.all([cookies(), auth()]);
  const sidebarCookie = cookieStore.get(SIDEBAR_COOKIE_NAME)?.value;
  const sidebarDefaultOpen = getSidebarDefaultOpenFromCookieValue(sidebarCookie);
  // Admin-only UI (the sidebar's Strata and Stage tiles) renders on the first paint from this
  // read. Access itself is still enforced by each admin page, model, and API on the server.
  const initialGatewayVisibility = await resolveInitialGatewayVisibility(userId);

  // Seed Clerk from the verified request; admin UI still receives the fresh server read.
  return (
    <ClerkProvider dynamic>
      <GatewayVisibilityProvider initial={initialGatewayVisibility}>
        <Providers>
          <ThemeColorSync />
          <SettingsCookieSync />
          <FontProvider>
            <ChatProvider>
              <AionLauncherProvider>
                <TTSProvider>
                  {/* Root ownership keeps the Realtime call alive across client navigation. */}
                  <PersonaSessionProvider>
                    <VoiceSessionProvider>
                      <SidebarProvider defaultOpen={sidebarDefaultOpen}>
                        <OnboardingHost>
                          <AppOnlyChrome signedIn={Boolean(userId)}>
                            <Sidebar />
                            <ControlCluster />
                          </AppOnlyChrome>
                          <main className="app-shell grow w-full overflow-hidden bg-transparent sm:bg-transparent-secondary h-full min-h-dvh">
                            <AppOnlyChrome signedIn={Boolean(userId)}>
                              <div
                                className={`${glass()} ${workspaceChromeHeight} ${workspaceChromeTop} absolute left-0 z-30 flex w-20 items-center rounded-br-lg pl-4 md:hidden`}
                                data-mobile-nav-chrome="sidebar-trigger"
                              >
                                <SidebarTrigger />
                              </div>
                              <div className="desktop-sidebar-trigger absolute top-4 left-0 z-30 hidden items-center pl-4 md:flex">
                                <SidebarTrigger />
                              </div>
                            </AppOnlyChrome>
                            <VoiceLiveBarPageAnchor />
                            {children}
                            <AionLauncherSurface />
                            <PerfHudGate />
                            <PerfMetricsNotice />
                            <Analytics />
                          </main>
                        </OnboardingHost>
                      </SidebarProvider>
                    </VoiceSessionProvider>
                  </PersonaSessionProvider>
                </TTSProvider>
              </AionLauncherProvider>
            </ChatProvider>
          </FontProvider>
        </Providers>
      </GatewayVisibilityProvider>
    </ClerkProvider>
  );
}
