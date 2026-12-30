"use client";

import { useEffect, useMemo, useState } from "react";

import { useHydrated } from "@/hooks/use-hydrated";
import {
  ARCADIA_DEFAULT_SUBMIT_BINDING,
  resolveSubmitBinding,
  type StoredSubmitBinding,
  type SubmitBinding,
} from "@/lib/core-input/submit-binding";
import { getSettings, USER_SETTINGS_STORAGE_KEY } from "@/lib/user-settings";

/** The saved send key, serialized so a re-read of the same value keeps the binding's identity. */
function readStored(): string | null {
  const stored = getSettings().submitBinding;

  return stored ? JSON.stringify(stored) : null;
}

/**
 * The user's send key, or `fallback` when none is saved. Hydration renders the fallback (the
 * server can't read local settings); the saved value follows right after, and on client
 * navigation it is read at once.
 */
export function useSubmitBinding(
  fallback: StoredSubmitBinding = ARCADIA_DEFAULT_SUBMIT_BINDING
): SubmitBinding {
  const hydrated = useHydrated();
  const [stored, setStored] = useState<string | null>(() => (hydrated ? readStored() : null));

  useEffect(() => {
    const sync = () => setStored(readStored());
    const storage = (event: StorageEvent) => {
      if (event.key === USER_SETTINGS_STORAGE_KEY || event.key === null) sync();
    };

    sync();
    window.addEventListener("organic-llm-settings", sync);
    window.addEventListener("storage", storage);

    return () => {
      window.removeEventListener("organic-llm-settings", sync);
      window.removeEventListener("storage", storage);
    };
  }, []);

  return useMemo(
    () => resolveSubmitBinding(stored === null ? undefined : JSON.parse(stored), fallback),
    [stored, fallback]
  );
}
