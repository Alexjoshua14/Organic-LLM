"use client";

import type { ComponentProps, ReactNode } from "react";
import type { ChatModel } from "@/lib/schemas/chat";
import type { ChatEffortLevel } from "@/lib/schemas/chat-effort";
import type { LabVoiceBarMode, ProductLabState } from "../_lib/lab-state";
import type { SimulatedChat } from "../_lib/use-simulated-chat";
import type { SandboxStage } from "@/components/sandbox/SandboxWorkspace";

import { MicIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { LAB_COMPOSER_PREF_KEYS, productLayout } from "../_lib/lab-state";

import { LabVoiceBar } from "./lab-voice-bar";
import { ThreadPreview } from "./thread-preview";

import { ComposerActionButton } from "@/components/chat/composer-action-button";
import { CoreInput } from "@/components/chat/core-input";
import { SandboxWorkspace } from "@/components/sandbox/SandboxWorkspace";
import { DEFAULT_COMPOSER_EFFORT, DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";
import { cn } from "@/lib/utils";

type CoreInputProps = ComponentProps<typeof CoreInput>;

/** The caller-owned refs only change when the composer renders; a light poll keeps the readout honest. */
const REF_READOUT_POLL_MS = 300;

type SendPayloadReadout = {
  modelName: string;
  effort: ChatEffortLevel;
  webSearch: boolean;
  memories: boolean;
  speechFriendly: boolean;
};

type ProductStageProps = {
  state: ProductLabState;
  chat: SimulatedChat;
  labPreview: boolean;
  /** The product knobs, shown under the readout in the workspace's sidebar. */
  panel: ReactNode;
  sidebar: SandboxStage["sidebar"];
  /** Bump to unmount and remount the composer (re-reads prefs, replays mount effects). */
  remountKey: number;
  /** The live bar's own End and Resume buttons move the lab's voice bar state. */
  onVoiceBarChange: (next: LabVoiceBarMode) => void;
};

/** The shipped `CoreInput` on a width-controlled stage, with the refs it writes read back out. */
export function ProductStage({
  state,
  chat,
  labPreview,
  panel,
  sidebar,
  remountKey,
  onVoiceBarChange,
}: ProductStageProps) {
  const modelRef = useRef<ChatModel>(DEFAULT_COMPOSER_MODEL);
  const effortRef = useRef<ChatEffortLevel>(DEFAULT_COMPOSER_EFFORT);
  const useWebSearchRef = useRef(false);
  const useMemoriesRef = useRef(true);
  const useSpeechFriendlyRef = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const [shellWidthPx, setShellWidthPx] = useState<number | null>(null);
  const [payload, setPayload] = useState<SendPayloadReadout | null>(null);

  // Same element CoreInput measures for its own breakpoints.
  useLayoutEffect(() => {
    const stage = stageRef.current;

    if (!stage) return;

    const shell = stage.querySelector<HTMLElement>("[data-prompt-input-shell]");

    if (!shell) return;

    const apply = () => setShellWidthPx(Math.round(shell.getBoundingClientRect().width));

    apply();

    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(apply);

    observer.observe(shell);

    return () => observer.disconnect();
  }, [remountKey]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next: SendPayloadReadout = {
        modelName: modelRef.current.name,
        effort: effortRef.current,
        webSearch: useWebSearchRef.current,
        memories: useMemoriesRef.current,
        speechFriendly: useSpeechFriendlyRef.current,
      };

      setPayload((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, REF_READOUT_POLL_MS);

    return () => window.clearInterval(id);
  }, []);

  const layout = shellWidthPx == null ? null : productLayout(state, shellWidthPx);
  const voiceActive = state.voiceBar !== "off";

  return (
    <SandboxWorkspace
      composer={
        <div ref={stageRef} data-core-input-lab-example>
          <LabVoiceBar mode={state.voiceBar} onModeChange={onVoiceBarChange}>
            <CoreInput
              key={remountKey}
              clearError={chat.clearError}
              defaultEffort={DEFAULT_COMPOSER_EFFORT}
              defaultModel={DEFAULT_COMPOSER_MODEL}
              disabled={state.disabled}
              effortLocalStorageKey={LAB_COMPOSER_PREF_KEYS.effort}
              effortRef={effortRef}
              enableMarkdownInputPreview={state.enableMarkdownInputPreview}
              error={chat.error}
              experience={state.experience === "none" ? undefined : state.experience}
              featureHints={state.featureHints}
              hideWebMemorySpeechToggles={state.hideWebMemorySpeechToggles}
              labPreview={labPreview}
              memoryLocalStorageKey={LAB_COMPOSER_PREF_KEYS.memories}
              modelLocalStorageKey={LAB_COMPOSER_PREF_KEYS.model}
              modelRef={modelRef}
              presentation={state.presentation}
              secondarySubmitPending={state.steerPending}
              sendMessage={chat.sendMessage as CoreInputProps["sendMessage"]}
              sentMessageShimmer={state.sentMessageShimmer}
              showContextBudget={state.showContextBudget}
              status={chat.status}
              stop={chat.stop}
              submitVariant={state.submitVariant}
              useMemoriesRef={useMemoriesRef}
              useSpeechFriendlyRef={state.speechChip ? useSpeechFriendlyRef : undefined}
              useWebSearchRef={useWebSearchRef}
              variant={state.variant}
              voiceControl={
                labPreview ? (
                  <ComposerActionButton
                    aria-label="Simulate live voice"
                    aria-pressed={voiceActive}
                    engaged={voiceActive}
                    title="Simulate live voice"
                    type="button"
                    onClick={() => onVoiceBarChange(voiceActive ? "off" : "live")}
                  >
                    <MicIcon aria-hidden className="size-4" />
                  </ComposerActionButton>
                ) : undefined
              }
              onSecondarySubmit={state.steerButton ? chat.recordSteer : undefined}
            />
          </LabVoiceBar>
        </div>
      }
      sidebar={
        <div className="space-y-stack-md">
          <div className="flex flex-wrap gap-1.5">
            <Readout label="Shell" value={shellWidthPx == null ? "—" : `${shellWidthPx}px`} />
            <Readout label="Presentation" value={state.presentation ?? "classic"} />
            <Readout
              label="Layout"
              tone={layout?.inBand ? "warn" : "default"}
              value={layout?.inBand ? `${layout.mode} · in band` : (layout?.mode ?? "—")}
            />
            <Readout label="Status" value={chat.status} />
            <Readout label="Model" value={payload?.modelName ?? "—"} />
            <Readout label="Effort" value={payload?.effort ?? "—"} />
            <Readout label="Search" value={onOff(payload?.webSearch)} />
            <Readout label="Memory" value={onOff(payload?.memories)} />
            <Readout label="Speech" value={onOff(payload?.speechFriendly)} />
            <Readout
              label={chat.lastSend?.kind === "steer" ? "Last steer" : "Last send"}
              value={
                chat.lastSend
                  ? `“${truncate(chat.lastSend.text, 36)}”${
                      chat.lastSend.fileCount ? ` +${chat.lastSend.fileCount} file(s)` : ""
                    }`
                  : "—"
              }
            />
          </div>
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {state.presentation === "next" || state.variant === "compact"
              ? "This composer stays condensed at every width. Open Composer options to inspect its settings."
              : "Layout follows the measured shell width. Inside the hysteresis band, the layout depends on which side you resized from."}{" "}
            {labPreview
              ? "Sends and voice are simulated."
              : "The other values come from the same refs a real send would read."}
          </p>
          {panel}
        </div>
      }
      stage={{
        label: "Sample thread",
        maxWidthPx: state.stageWidthPx,
        className: state.showStageBounds
          ? "rounded-xl outline-1 outline-dashed outline-border/50 outline-offset-8"
          : undefined,
        startAtEnd: true,
        sidebar,
      }}
    >
      {state.showThread ? <ThreadPreview /> : null}
    </SandboxWorkspace>
  );
}

function onOff(value: boolean | undefined): string {
  if (value == null) return "—";

  return value ? "on" : "off";
}

function truncate(text: string, max: number): string {
  const trimmed = text.trim();

  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function Readout({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "warn";
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/50 bg-background/40 px-2 py-1 text-2xs">
      <span className="shrink-0 uppercase tracking-wider text-muted-foreground">{label}</span>
      <span
        className={cn(
          "truncate font-mono",
          tone === "warn" ? "text-amber-700 dark:text-amber-300" : "text-foreground"
        )}
      >
        {value}
      </span>
    </span>
  );
}
