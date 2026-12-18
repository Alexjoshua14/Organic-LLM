"use client";

import { useAuth } from "@clerk/nextjs";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

import {
  getSandboxVisitHref,
  recordSandboxVisit,
  SANDBOX_VISITS_CHANGED,
} from "@/lib/sandbox/visits";
import { observeSandboxView } from "@/lib/sandbox/visits-observer";

export function SandboxVisitTracker() {
  const pathname = usePathname();
  const { userId } = useAuth();
  const href = pathname ? getSandboxVisitHref(pathname) : undefined;

  useEffect(() => {
    if (!href || !userId) return;

    return observeSandboxView(() => {
      try {
        if (recordSandboxVisit(window.localStorage, userId, href)) {
          window.dispatchEvent(new Event(SANDBOX_VISITS_CHANGED));
        }
      } catch {
        // The browser can deny access to localStorage itself.
      }
    });
  }, [href, userId]);

  return null;
}
