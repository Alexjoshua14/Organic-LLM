import type { Metadata } from "next";

import { StrataLibrary } from "./_components/StrataLibrary";

import LiquidChromePage from "@/components/layout/liquid-chrome-page";
import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Strata"),
};

export default function StrataBrowserPage() {
  return (
    <LiquidChromePage transparentBackground className="items-stretch justify-start overflow-hidden">
      <AdaptiveLiquidChrome dimIntensity={0.78} />
      <StrataLibrary />
    </LiquidChromePage>
  );
}
