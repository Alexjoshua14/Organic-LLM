import type { Metadata } from "next";

import { notFound } from "next/navigation";

import { StrataPageClient } from "../_components/StrataPageClient";
import { loadStrataDocument } from "../load-workspace";

import LiquidChromePage from "@/components/layout/liquid-chrome-page";
import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import { resolveStrataBrowserTabTitlePrimary } from "@/lib/metadata/resolve-browser-tab-title";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";
import { isStrataPreviewReadOnly } from "@/lib/strata/preview-read-only";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const document = await loadStrataDocument(slug);

  return tabTitleMetadata(
    document?.dbAvailable ? resolveStrataBrowserTabTitlePrimary(document.initialData) : null,
    "Strata"
  );
}

export default async function StrataPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const document = await loadStrataDocument(slug);

  if (!document) notFound();

  return (
    <LiquidChromePage transparentBackground className="items-stretch justify-start overflow-hidden">
      <AdaptiveLiquidChrome dimIntensity={0.45} dimIntensityFull={0.62} />
      <div className="relative z-10 flex h-full min-h-0 w-full flex-col">
        <StrataPageClient key={slug} {...document} readOnly={isStrataPreviewReadOnly()} />
      </div>
    </LiquidChromePage>
  );
}
