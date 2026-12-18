"use client";

import { useAuth } from "@clerk/nextjs";
import { useMemo, useSyncExternalStore } from "react";

import {
  parseSandboxVisit,
  SANDBOX_VISITS_CHANGED,
  sandboxVisitStorageKey,
  type SandboxVisit,
  type SandboxVisits,
} from "@/lib/sandbox/visits";

const emptySnapshot = () => "[]";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(SANDBOX_VISITS_CHANGED, notify);

  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(SANDBOX_VISITS_CHANGED, notify);
  };
}

export function useSandboxVisits(hrefs: readonly string[]): SandboxVisits {
  const { userId } = useAuth();
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      if (!userId) return emptySnapshot();

      try {
        return JSON.stringify(
          hrefs.map((href) => window.localStorage.getItem(sandboxVisitStorageKey(userId, href)))
        );
      } catch {
        return emptySnapshot();
      }
    },
    emptySnapshot
  );

  return useMemo(() => {
    const visits = new Map<string, SandboxVisit>();
    const rawVisits = JSON.parse(snapshot) as (string | null)[];

    rawVisits.forEach((raw, index) => {
      const visit = parseSandboxVisit(raw);

      if (visit) visits.set(hrefs[index], visit);
    });

    return visits;
  }, [hrefs, snapshot]);
}
