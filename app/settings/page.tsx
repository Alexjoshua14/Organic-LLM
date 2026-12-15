"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useAuth, useUser } from "@clerk/nextjs";
import { X } from "lucide-react";

import { Switch } from "@/components/design-system/switch";
import { BackgroundActivitySetting } from "@/components/settings/background-activity-setting";
import { LightweightModeSetting } from "@/components/settings/lightweight-mode-setting";
import { PerformanceMetricsSetting } from "@/components/settings/performance-metrics-setting";
import Page from "@/components/layout/page";
import { PageTopBar } from "@/components/layout/page-top-bar";
import { ReturnButton } from "@/components/ReturnButton";
import { Tabs } from "@/components/third-party/ui/tabs";
import { Profile } from "@/lib/schemas/profiles";
import { isSettingsPageTab, SETTINGS_PAGE_TITLE } from "@/config/settings-page";
import ChatsSettings from "@/components/settings/chatsSettings";
import MemorySettings from "@/components/settings/memorySettings";
import FontSetting from "@/components/settings/FontSetting";
import { CaptionTipScope } from "@/components/settings/caption-tip-scope";
import { ConnectorsSettingsTab } from "@/components/settings/connectors/ConnectorsSettingsTab";
import { ProfileView } from "@/components/settings/profile";
import { AccountDeletion } from "@/components/settings/AccountDeletion";
import { DangerZone } from "@/components/settings/DangerZone";
import { QuickSettingRow } from "@/components/settings/quick-setting-row";
import { SettingsHelp } from "@/components/settings/settings-help";
import { SettingsRow } from "@/components/settings/SettingsRow";
import {
  SettingsPanel,
  SettingsSectionHeading,
  SettingsShell,
  SettingsTabRail,
  SettingsTabsContent,
  SettingsTabsList,
  SettingsTabsTrigger,
} from "@/components/settings/settings-shell";
import { ThemeSwitch } from "@/components/shared/theme-switch";
import { useOnboardingSnapshot } from "@/hooks/use-onboarding";
import { onboardingActions } from "@/lib/onboarding/onboarding-actions";
import { getSettings, setSettings } from "@/lib/user-settings";
import { cn } from "@/lib/utils";

const showDevSettings = process.env.NEXT_PUBLIC_SHOW_DEV_SETTINGS === "true";

export default function SettingsPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [ttsWholeMessage, setTtsWholeMessage] = useState(true);
  const [zeroDataRetention, setZeroDataRetention] = useState(false);
  const [coalescenceMode, setCoalescenceMode] = useState(false);
  const [experimentalArcadiaMarkdownPreview, setExperimentalArcadiaMarkdownPreview] =
    useState(false);
  const onboarding = useOnboardingSnapshot();
  const [experimentalContextEffort, setExperimentalContextEffort] = useState(false);
  const [experimentalThreadTuning, setExperimentalThreadTuning] = useState(false);
  const [experimentalKnowledgeCapsuleTitles, setExperimentalKnowledgeCapsuleTitles] =
    useState(false);
  const { userId } = useAuth();
  const { user } = useUser();
  const clerkEmail = user?.primaryEmailAddress?.emailAddress ?? null;

  const [profileHintDismissed, setProfileHintDismissed] = useState(true); // default hidden to avoid flash
  const [settingsTab, setSettingsTab] = useState("profile");

  useEffect(() => {
    setProfileHintDismissed(localStorage.getItem("profile-hint-dismissed") === "1");
    const requested = new URLSearchParams(window.location.search).get("tab");

    if (isSettingsPageTab(requested) && (requested !== "advanced" || showDevSettings)) {
      setSettingsTab(requested);
    }
  }, []);
  const dismissProfileHint = useCallback(() => {
    setProfileHintDismissed(true);
    localStorage.setItem("profile-hint-dismissed", "1");
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setTtsWholeMessage(getSettings().ttsWholeMessage);
      setZeroDataRetention(getSettings().zeroDataRetention);
      setCoalescenceMode(getSettings().coalescenceMode);
      setExperimentalArcadiaMarkdownPreview(getSettings().experimentalArcadiaMarkdownPreview);
      setExperimentalContextEffort(getSettings().experimentalContextEffort);
      setExperimentalThreadTuning(getSettings().experimentalThreadTuning);
      setExperimentalKnowledgeCapsuleTitles(getSettings().experimentalKnowledgeCapsuleTitles);
    }
  }, []);

  useEffect(() => {
    const fetchUserProfile = async () => {
      if (!userId) {
        setProfileLoading(false);

        return;
      }

      setProfileLoading(true);
      setProfileError(null);

      try {
        const res = await fetch("/api/profile");
        const payload = (await res.json().catch(() => ({}))) as {
          data?: Profile;
          error?: string;
        };

        if (!res.ok) {
          throw new Error(payload.error ?? "Failed to load profile");
        }

        setProfile(payload.data ?? null);
      } catch (error) {
        setProfileError(error instanceof Error ? error.message : "Failed to load profile");
      } finally {
        setProfileLoading(false);
      }
    };

    fetchUserProfile();
  }, [userId]);

  return (
    <Page>
      <PageTopBar
        className="grid shrink-0 grid-cols-[1fr_auto_1fr] px-inset-lg pt-[calc(3.5rem+env(safe-area-inset-top,0px))] pb-0 md:px-16 md:pt-inset-lg"
        leading={<ReturnButton compactOnMobile />}
        title={SETTINGS_PAGE_TITLE}
        trailing={<span />}
        withSideClearance={false}
      />
      <div className="flex-1 w-full overflow-auto [scrollbar-gutter:stable] px-inset-lg pb-stack-2xl md:px-inset-2xl">
        <CaptionTipScope>
          <SettingsShell>
            <Tabs className="w-full" value={settingsTab} onValueChange={setSettingsTab}>
              <SettingsTabRail>
                <SettingsTabsList>
                  <SettingsTabsTrigger value="profile">Profile</SettingsTabsTrigger>
                  <SettingsTabsTrigger value="connectors">Connectors</SettingsTabsTrigger>
                  <SettingsTabsTrigger value="chats">Chats</SettingsTabsTrigger>
                  <SettingsTabsTrigger value="memory">Memory</SettingsTabsTrigger>
                  <SettingsTabsTrigger value="appearance">Appearance</SettingsTabsTrigger>
                  <SettingsTabsTrigger value="ai">AI</SettingsTabsTrigger>
                  <SettingsTabsTrigger value="privacy">Privacy</SettingsTabsTrigger>
                  {showDevSettings && (
                    <SettingsTabsTrigger value="advanced">Advanced</SettingsTabsTrigger>
                  )}
                </SettingsTabsList>
              </SettingsTabRail>

              <SettingsTabsContent value="profile">
                <SettingsPanel className="space-y-stack-2xl" measure="narrow">
                  {!profileHintDismissed && (
                    <div
                      className={cn(
                        "flex items-start gap-inline-sm rounded-lg border border-border/60 bg-muted/40 px-inset-md py-inset-sm text-xs leading-snug text-muted-foreground",
                        "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1 motion-safe:duration-200"
                      )}
                    >
                      <span className="flex-1">
                        Your profile uses your account info plus an about me that can be
                        AI-generated or written by you, cached locally.
                      </span>
                      <button
                        aria-label="Dismiss"
                        className="organic-focus shrink-0 rounded-sm p-inset-sm text-muted-foreground/60 hover:text-foreground"
                        type="button"
                        onClick={dismissProfileHint}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  )}
                  <Suspense fallback={<div className="h-48 animate-pulse rounded-xl bg-muted" />}>
                    {profileLoading ? (
                      <div className="h-48 animate-pulse rounded-xl bg-muted" />
                    ) : (
                      <>
                        {profileError && (
                          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-inset-lg py-inset-md text-sm text-destructive">
                            {profileError}
                          </div>
                        )}
                        <ProfileView
                          displayName={profile?.display_name ?? user?.fullName ?? null}
                          email={clerkEmail}
                          profile={profile}
                        />
                      </>
                    )}
                  </Suspense>
                </SettingsPanel>
              </SettingsTabsContent>

              <SettingsTabsContent value="connectors">
                <SettingsPanel measure="wide">
                  <ConnectorsSettingsTab />
                </SettingsPanel>
              </SettingsTabsContent>

              <SettingsTabsContent value="chats">
                <SettingsPanel className="flex flex-col gap-stack-2xl" measure="narrow">
                  <SettingsSectionHeading
                    description="Your chat threads: filter by archive state, open a row for summary and actions."
                    title="Chats"
                  />
                  <ChatsSettings />
                </SettingsPanel>
              </SettingsTabsContent>

              <SettingsTabsContent value="memory">
                <SettingsPanel className="flex flex-col gap-stack-2xl" measure="narrow">
                  <SettingsSectionHeading
                    description={
                      <>
                        What Organic LLM has stored and can retrieve across any thread.
                        <br />
                        Semantically searchable so the right context surfaces when you need it.
                      </>
                    }
                    descriptionId="memory-lens-description"
                    title="Persisted memory"
                  />
                  <MemorySettings />
                </SettingsPanel>
              </SettingsTabsContent>

              <SettingsTabsContent value="appearance">
                <SettingsPanel className="space-y-stack-2xl" measure="narrow">
                  <SettingsSectionHeading title="Appearance" />
                  <section className="space-y-stack-lg sm:space-y-stack-md">
                    <div className="space-y-stack-sm">
                      <h3 className="text-sm font-medium text-foreground">Theme</h3>
                      <ThemeSwitch className="[&>button]:min-h-11" showLabels />
                    </div>
                    <QuickSettingRow
                      caption="Show threads from all chat experiences in the sidebar and collect generated content in the spatial library. Off keeps the sidebar focused on main chat."
                      label="Coalescence Mode"
                    >
                      <Switch
                        aria-label="Coalescence Mode"
                        isSelected={coalescenceMode}
                        onValueChange={(enabled) => {
                          setCoalescenceMode(enabled);
                          setSettings({ coalescenceMode: enabled });
                        }}
                      />
                    </QuickSettingRow>
                    <LightweightModeSetting compact />
                  </section>
                  {onboarding.status === "ready" ? (
                    <QuickSettingRow
                      caption="Show occasional tips. Read or replay them from the Guide (?)."
                      label="Feature tips"
                    >
                      <Switch
                        aria-label="Feature tips"
                        isSelected={onboarding.state.tipsEnabled}
                        onValueChange={(enabled) => onboardingActions.setTipsEnabled(enabled)}
                      />
                    </QuickSettingRow>
                  ) : null}
                  <FontSetting />
                  <SettingsHelp title="Experimental appearance">
                    <div className="space-y-stack-sm">
                      <QuickSettingRow
                        caption="Preview formatted Markdown while drafting in Arcadia. This experimental feature may change."
                        label="Arcadia markdown preview"
                      >
                        <Switch
                          aria-label="Arcadia markdown preview (experimental)"
                          isSelected={experimentalArcadiaMarkdownPreview}
                          onValueChange={(enabled) => {
                            setExperimentalArcadiaMarkdownPreview(enabled);
                            setSettings({ experimentalArcadiaMarkdownPreview: enabled });
                          }}
                        />
                      </QuickSettingRow>
                      <QuickSettingRow
                        caption="Choose Instant, Quick, or Heavy memory compilation in Arcadia. Off uses the default memory retrieval. This beta feature may change."
                        label="Context effort"
                      >
                        <Switch
                          aria-label="Context effort (beta)"
                          isSelected={experimentalContextEffort}
                          onValueChange={(enabled) => {
                            setExperimentalContextEffort(enabled);
                            setSettings({ experimentalContextEffort: enabled });
                          }}
                        />
                      </QuickSettingRow>
                      <QuickSettingRow
                        caption="Arcadia only. Tell a thread what you're working on and Auto pins the model best suited to it, with a brief on why and when to delegate. /persona tunes how that thread answers. This experimental feature may change."
                        label="Thread tuning"
                      >
                        <Switch
                          aria-label="Thread tuning (experimental)"
                          isSelected={experimentalThreadTuning}
                          onValueChange={(enabled) => {
                            setExperimentalThreadTuning(enabled);
                            setSettings({ experimentalThreadTuning: enabled });
                          }}
                        />
                      </QuickSettingRow>
                      <QuickSettingRow
                        caption="Experimental / Coalescence. New and regenerated titles use action + subject + optional detail, with at most 5 words total and 2 per part. Explore the grammar in /sandbox/prototypes/knowledge-capsules. Off uses the current short-title phrasing."
                        label="Knowledge capsule titles"
                      >
                        <Switch
                          aria-label="Knowledge capsule titles (experimental)"
                          isSelected={experimentalKnowledgeCapsuleTitles}
                          onValueChange={(enabled) => {
                            setExperimentalKnowledgeCapsuleTitles(enabled);
                            setSettings({ experimentalKnowledgeCapsuleTitles: enabled });
                          }}
                        />
                      </QuickSettingRow>
                    </div>
                  </SettingsHelp>
                </SettingsPanel>
              </SettingsTabsContent>

              <SettingsTabsContent value="ai">
                <SettingsPanel className="flex flex-col gap-stack-2xl" measure="narrow">
                  <SettingsSectionHeading title="AI" />
                  <BackgroundActivitySetting />
                </SettingsPanel>
              </SettingsTabsContent>

              <SettingsTabsContent value="privacy">
                <SettingsPanel className="flex flex-col gap-stack-2xl" measure="narrow">
                  <SettingsSectionHeading title="Privacy" />
                  <p className="text-sm text-muted-foreground">
                    <Link
                      className="organic-focus rounded-sm text-foreground underline decoration-foreground/40 hover:decoration-foreground"
                      href="/privacy-and-security"
                    >
                      Read our Privacy & Security page
                    </Link>{" "}
                    for a full overview of how we handle your data.
                  </p>
                  <section className="space-y-stack-2xl">
                    <SettingsRow
                      mainText={
                        zeroDataRetention
                          ? "External LLMs do not retain your prompts, outputs, or data."
                          : "External LLMs may retain your prompts, outputs, or data."
                      }
                      subtext="When on, external LLMs do not retain prompts, outputs, or other sensitive data. Your data is deleted immediately and permanently after each request. No action is needed on your side. With Organic LLM, use Memory off and delete threads to ensure no data is retained."
                      title="Zero Data Retention"
                    >
                      <Switch
                        aria-label="Zero Data Retention"
                        isSelected={zeroDataRetention}
                        onValueChange={(zdr) => {
                          setZeroDataRetention(zdr);
                          setSettings({ zeroDataRetention: zdr });
                        }}
                      />
                    </SettingsRow>
                    <PerformanceMetricsSetting />
                    <DangerZone>
                      <AccountDeletion />
                    </DangerZone>
                  </section>
                </SettingsPanel>
              </SettingsTabsContent>

              {showDevSettings && (
                <SettingsTabsContent value="advanced">
                  <SettingsPanel className="flex flex-col gap-stack-2xl" measure="narrow">
                    <SettingsSectionHeading title="Advanced" />
                    <section className="space-y-stack-2xl">
                      <div className="flex flex-col gap-stack-sm">
                        <h3 className="text-sm font-medium text-foreground">TTS (developer)</h3>
                        <div className="flex items-center gap-inline-md">
                          <Switch
                            aria-label="TTS: whole message or first section only"
                            isSelected={ttsWholeMessage}
                            onValueChange={(whole) => {
                              setTtsWholeMessage(whole);
                              setSettings({ ttsWholeMessage: whole });
                            }}
                          />
                          <span className="text-sm text-muted-foreground">
                            Play whole message when clicking TTS (off = first section only)
                          </span>
                        </div>
                      </div>
                    </section>
                  </SettingsPanel>
                </SettingsTabsContent>
              )}
            </Tabs>
          </SettingsShell>
        </CaptionTipScope>
      </div>
    </Page>
  );
}
