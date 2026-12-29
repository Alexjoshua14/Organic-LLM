"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { useEffect, useRef } from "react";

import { PerfWebVitals } from "./perf-web-vitals";

import { usePerfInspector } from "@/hooks/use-perf-inspector";
import { usePerfSession } from "@/hooks/use-perf-session";
import { perfRouteTemplate } from "@/lib/perf/events";
import { PERF_PHASES } from "@/lib/perf/journeys";
import { mark, startJourney } from "@/lib/perf/trace-store";

const PerfHud = dynamic(() => import("./perf-hud").then((m) => m.PerfHud), { ssr: false });

function isModifiedClick(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

export function PerfHudGate() {
  const pathname = usePathname() ?? "";
  const { isLoaded, isSignedIn, userId, sessionId } = useAuth();
  const requested = usePerfSession({ isLoaded, isSignedIn, pathname, userId });
  const hudEnabled = usePerfInspector(requested, sessionId);
  // Journey triggers run for any signed-in session; they record only if collection is allowed.
  const enabled = isLoaded && isSignedIn === true;
  const prevPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const onClick = (event: MouseEvent) => {
      if (isModifiedClick(event)) return;

      const target = event.target;

      if (!(target instanceof Element)) return;

      const anchor = target.closest("a");

      if (!anchor) return;

      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.origin !== window.location.origin || anchor.hasAttribute("download")) return;
      const destination = anchor.pathname;
      const route = perfRouteTemplate(destination);

      if (destination === window.location.pathname) return;
      if (route === "/arcadia") startJourney("to-arcadia", "link");
      if (route === "/arcadia/[id]" || route === "/chat/[id]") {
        startJourney("thread-switch", "link", { destination });
      }
    };

    document.addEventListener("click", onClick, true);

    return () => {
      document.removeEventListener("click", onClick, true);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      prevPathRef.current = null;

      return;
    }

    if (prevPathRef.current !== null && prevPathRef.current !== pathname) {
      mark(PERF_PHASES.navCommitted, { path: pathname });
    }

    prevPathRef.current = pathname;
  }, [enabled, pathname]);

  return (
    <>
      <PerfWebVitals isLoaded={isLoaded} signedIn={enabled} />
      {hudEnabled ? <PerfHud /> : null}
    </>
  );
}
