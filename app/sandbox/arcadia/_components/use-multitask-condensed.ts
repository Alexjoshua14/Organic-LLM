"use client";

import { useMemo, useSyncExternalStore } from "react";

import { MULTITASK_DASHBOARD_WIDE_MIN_PX } from "@/lib/arcadia/multitask/layout-mode";

const query = `(max-width: ${MULTITASK_DASHBOARD_WIDE_MIN_PX - 1}px)`;

/** CSS selects the controls until hydration. Client navigations know the width immediately. */
export function useMultitaskCondensed(): boolean | null {
  const viewport = useMemo(() => {
    const media = typeof window === "undefined" ? null : window.matchMedia(query);

    return {
      subscribe(onChange: () => void) {
        media?.addEventListener("change", onChange);

        return () => media?.removeEventListener("change", onChange);
      },
      read: () => media?.matches ?? null,
    };
  }, []);

  return useSyncExternalStore(viewport.subscribe, viewport.read, () => null);
}
