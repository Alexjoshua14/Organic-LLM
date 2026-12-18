import type { Metadata } from "next";

import { PrototypeGalleryTiers } from "./_components/prototype-gallery-tiers";
import { prototypes } from "./_config/prototypes";

import LiquidChromePage from "@/components/layout/liquid-chrome-page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Prototypes"),
};

function TierRule({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("mb-5 mt-12 flex select-none items-center gap-4", className)}>
      <span className="text-2xs font-medium uppercase tracking-[0.22em] text-muted-foreground/80">
        {label}
      </span>
      <div
        aria-hidden
        className="h-px flex-1 bg-linear-to-r from-border/70 to-transparent dark:from-white/10"
      />
    </div>
  );
}

export default function PrototypesGalleryPage() {
  return (
    <LiquidChromePage transparentBackground className="items-stretch justify-start overflow-hidden">
      <AdaptiveLiquidChrome dimIntensity={0.45} />
      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto pb-20">
        <PageContentFrame maxWidth="6xl">
          <PageNavBack className="mb-8" href="/sandbox">
            ← Sandbox
          </PageNavBack>

          <header className="mb-12 text-center sm:mb-14">
            <p className="mb-3 select-none text-2xs uppercase tracking-[0.28em] text-muted-foreground/70">
              Sandbox · {prototypes.length} experiments
            </p>
            <h1 className="mb-3 font-commissioner text-4xl font-extralight tracking-tight text-foreground sm:text-5xl">
              Prototypes
            </h1>
            <p className="mx-auto max-w-2xl select-none text-sm text-muted-foreground">
              Standalone slices of interface and experience design. Open &ldquo;What is this?&rdquo;
              on any prototype for design intent, usage notes, and DMZ intelligence transfer.
            </p>
          </header>

          <PrototypeGalleryTiers
            headings={{
              flagship: <TierRule className="mt-0" label="Flagship" />,
              featured: <TierRule label="In rotation" />,
              library: <TierRule label="Library" />,
            }}
          />
        </PageContentFrame>
      </div>
    </LiquidChromePage>
  );
}
