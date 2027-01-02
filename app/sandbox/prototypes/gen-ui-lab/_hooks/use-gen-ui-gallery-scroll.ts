"use client";

import { useCallback, useEffect, useRef } from "react";

type UseGenUiGalleryScrollOptions<T extends string> = {
  enabled: boolean;
  sectionTypes: T[];
  selectedType: T;
  onSelectType: (type: T) => void;
};

/**
 * Reforge-style gallery paging: full-height snap sections + active index sync.
 * Uses native scroll-snap (not wheel hijacking) for nested panel safety.
 * `T` is the gallery's archetype id: Gen UI block types plus any lab-only pages.
 */
export function useGenUiGalleryScroll<T extends string>({
  enabled,
  sectionTypes,
  selectedType,
  onSelectType,
}: UseGenUiGalleryScrollOptions<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Partial<Record<T, HTMLElement | null>>>({});
  const ratiosRef = useRef<Partial<Record<T, number>>>({});
  const selectedTypeRef = useRef(selectedType);

  selectedTypeRef.current = selectedType;

  const scrollToType = useCallback((type: T) => {
    const node = sectionRefs.current[type];

    if (!node) return;

    // WebKit can stop a smooth jump at the first intervening snap page. For
    // neighbours let the gallery CSS choose motion, including reduced motion.
    const root = scrollRef.current;
    const skipPages =
      root &&
      Math.abs(node.getBoundingClientRect().top - root.getBoundingClientRect().top) >
        root.clientHeight;

    node.scrollIntoView({ behavior: skipPages ? "instant" : "auto", block: "start" });
  }, []);

  useEffect(() => {
    if (!enabled) return;

    scrollToType(selectedTypeRef.current);
  }, [enabled, scrollToType]);

  useEffect(() => {
    if (!enabled || !scrollRef.current) return;

    const root = scrollRef.current;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const type = entry.target.getAttribute("data-archetype") as T | null;

          if (!type) continue;

          ratiosRef.current[type] = entry.intersectionRatio;
        }

        let bestType: T | null = null;
        let bestRatio = 0;

        for (const type of sectionTypes) {
          const ratio = ratiosRef.current[type] ?? 0;

          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestType = type;
          }
        }

        if (bestType && bestRatio >= 0.45 && bestType !== selectedTypeRef.current) {
          onSelectType(bestType);
        }
      },
      {
        root,
        threshold: [0, 0.25, 0.45, 0.6, 0.75, 1],
      }
    );

    const nodes = root.querySelectorAll<HTMLElement>("[data-archetype]");

    nodes.forEach((node) => observer.observe(node));

    return () => observer.disconnect();
  }, [enabled, onSelectType, sectionTypes]);

  // One callback per type, kept for the hook's life: a fresh function every render would change a
  // gallery item's props and re-render all of them whenever the shell's state changes.
  const registerRefs = useRef<Partial<Record<T, (node: HTMLElement | null) => void>>>({});
  const registerSection = useCallback((type: T) => {
    return (registerRefs.current[type] ??= (node: HTMLElement | null) => {
      sectionRefs.current[type] = node;
    });
  }, []);

  const scrollToIndex = useCallback(
    (index: number) => {
      const type = sectionTypes[index];

      if (!type) return;

      onSelectType(type);
      scrollToType(type);
    },
    [onSelectType, scrollToType, sectionTypes]
  );

  const selectedIndex = Math.max(0, sectionTypes.indexOf(selectedType));

  return {
    scrollRef,
    registerSection,
    scrollToType,
    scrollToIndex,
    selectedIndex,
  };
}
