"use client";

import { useState } from "react";

import { LiveVoiceStage } from "./LiveVoiceStage";
import { ReadAloudStage } from "./ReadAloudStage";
import { type SpeakMode } from "./SpeakModeSwitch";

import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import Page from "@/components/layout/page";

export function SpeakShell() {
  const [mode, setMode] = useState<SpeakMode>("live");
  // The Read aloud draft outlives the mode switch (Live and back keeps it). Memory only: the
  // pasted text is never written to storage.
  const [readAloudDraft, setReadAloudDraft] = useState("");

  return (
    <Page
      chrome="full-bleed"
      liquidChromeBackground
      transparentBackground
      className="!items-stretch !justify-stretch overflow-hidden"
    >
      <AdaptiveLiquidChrome dimIntensity={0.5} dimIntensityFull={0.65} />
      <div className="relative z-10 flex h-full min-h-0 w-full flex-col">
        {mode === "live" ? (
          <LiveVoiceStage onExit={() => setMode("read")} />
        ) : (
          <ReadAloudStage
            text={readAloudDraft}
            onExit={() => setMode("live")}
            onTextChange={setReadAloudDraft}
          />
        )}
      </div>
    </Page>
  );
}
