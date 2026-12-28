"use client";

import { useEffect, useState } from "react";

import { useHydrated } from "@/hooks/use-hydrated";
import { getSettings } from "@/lib/user-settings";

/**
 * Reactive "Thread tuning (experimental)" flag. Hydration matches the request's cookie seed;
 * client navigation reads the saved setting at once.
 */
export function useThreadTuningSettings(initialEnabled?: boolean): boolean {
  const hydrated = useHydrated();
  const [enabled, setEnabled] = useState(() =>
    hydrated ? getSettings().experimentalThreadTuning : (initialEnabled ?? false)
  );

  useEffect(() => {
    const sync = () => setEnabled(getSettings().experimentalThreadTuning);

    sync();
    window.addEventListener("organic-llm-settings", sync);

    return () => window.removeEventListener("organic-llm-settings", sync);
  }, []);

  return enabled;
}
