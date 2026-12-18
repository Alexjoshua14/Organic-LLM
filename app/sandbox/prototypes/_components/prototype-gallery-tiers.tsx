"use client";

import type { ReactNode } from "react";

import { getPrototypeHref, getPrototypeTiers, type PrototypeTierId } from "../_config/prototypes";

import { PrototypeCard } from "./prototype-card";

import { useSandboxVisits } from "@/hooks/use-sandbox-visits";
import { orderBySandboxVisits, prototypeVisitHrefs } from "@/lib/sandbox/visits";
import { cn } from "@/lib/utils";

/** Entrance stagger step; capped so late library cards don't feel like they lag the page. */
const ENTER_STAGGER_MS = 45;
const ENTER_STAGGER_CAP_MS = 500;

const fallback = getPrototypeTiers();
const fallbackOrder = [...fallback.flagship, ...fallback.featured, ...fallback.library];

export function PrototypeGalleryTiers({
  headings,
}: {
  headings: Record<PrototypeTierId, ReactNode>;
}) {
  const visits = useSandboxVisits(prototypeVisitHrefs);
  const sorted = orderBySandboxVisits(fallbackOrder, ({ slug }) => getPrototypeHref(slug), visits);
  const featuredStart = fallback.flagship.length;
  const libraryStart = featuredStart + fallback.featured.length;
  const [spotlight, ...heroes] = sorted.slice(0, featuredStart);
  const featured = sorted.slice(featuredStart, libraryStart);
  const library = sorted.slice(libraryStart);

  let enterIndex = 0;
  const nextDelay = () => Math.min(enterIndex++ * ENTER_STAGGER_MS, ENTER_STAGGER_CAP_MS);

  return (
    <>
      {headings.flagship}
      <div className="grid gap-4 sm:gap-5">
        {spotlight && (
          <PrototypeCard enterDelayMs={nextDelay()} prototype={spotlight} variant="spotlight" />
        )}
        {heroes.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
            {heroes.map((p) => (
              <PrototypeCard key={p.slug} enterDelayMs={nextDelay()} prototype={p} variant="hero" />
            ))}
          </div>
        )}
      </div>

      {headings.featured}
      <div className="grid gap-4 sm:grid-cols-2">
        {featured.map((p, i) => (
          <PrototypeCard
            key={p.slug}
            className={cn(featured.length % 2 === 1 && i === 0 && "sm:col-span-2")}
            enterDelayMs={nextDelay()}
            prototype={p}
            variant="featured"
          />
        ))}
      </div>

      {headings.library}
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {library.map((p) => (
          <PrototypeCard key={p.slug} enterDelayMs={nextDelay()} prototype={p} variant="compact" />
        ))}
      </div>
    </>
  );
}
