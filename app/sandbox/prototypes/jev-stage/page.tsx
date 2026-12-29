import type { Metadata } from "next";

import { JevStageLab } from "./_components/jev-stage-lab";
import styles from "./jev-stage-chrome.module.css";

import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import { glassFrost } from "@/components/design-system/primitives";
import Page from "@/components/layout/page";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Jev Stage"),
};

export default function JevStagePrototypePage() {
  // Page hides overflow on x alone, making y scrollable when the compact editor runs
  // past the grid. Only the reply, pieces and panels should scroll, even on focus.
  return (
    <Page
      chrome="full-bleed"
      className="isolate overflow-clip !gap-0 !items-stretch !justify-start"
      liquidChromeBackground
    >
      <div
        aria-hidden
        className={cn(
          styles.background,
          "pointer-events-none absolute inset-0 opacity-40 dark:opacity-30"
        )}
      >
        <AdaptiveLiquidChrome cover="parent" interactive={false} />
      </div>
      <div
        aria-hidden
        className={cn(glassFrost({ depth: "floating" }), "pointer-events-none absolute inset-0")}
      />
      <div className={cn(styles.surface, "relative z-10 flex min-h-0 flex-1")}>
        <JevStageLab />
      </div>
    </Page>
  );
}
