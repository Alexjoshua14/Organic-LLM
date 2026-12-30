import type { Metadata } from "next";

import Link from "next/link";

import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import { glass } from "@/components/design-system/primitives";
import LiquidChromePage from "@/components/layout/liquid-chrome-page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";
import { sandboxExperiments } from "@/lib/sandbox/experiments";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Experiments"),
};

export default function ExperimentsPage() {
  return (
    <LiquidChromePage transparentBackground className="items-stretch justify-start overflow-hidden">
      <AdaptiveLiquidChrome dimIntensity={0.45} />
      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto pb-16">
        <PageContentFrame maxWidth="6xl">
          <PageNavBack className="mb-stack-3xl" href="/sandbox">
            ← Sandbox
          </PageNavBack>
          <h1 className="mb-stack-2xl font-commissioner text-3xl font-light tracking-tight text-foreground">
            Experiments
          </h1>
          <div className="grid grid-cols-1 gap-inline-md md:grid-cols-2 lg:grid-cols-3">
            {sandboxExperiments.map((experiment) => (
              <Link
                key={experiment.href}
                className={cn(
                  glass(),
                  "group flex flex-col gap-stack-sm rounded-2xl border border-border/70 p-inset-lg backdrop-blur-xl",
                  "transition-colors duration-300 ease-in-out hover:bg-muted/40"
                )}
                href={experiment.href}
              >
                <h2 className="font-commissioner text-lg font-light text-foreground">
                  {experiment.title}
                </h2>
                <p className="text-sm text-muted-foreground">{experiment.question}</p>
              </Link>
            ))}
          </div>
        </PageContentFrame>
      </div>
    </LiquidChromePage>
  );
}
