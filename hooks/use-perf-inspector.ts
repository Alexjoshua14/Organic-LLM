"use client";

import { useEffect, useState } from "react";

import { stopPerfObservers } from "@/lib/perf/measure";
import {
  isPerfReportingAllowed,
  setPerfEnabled,
  setPerfInspectorAllowed,
} from "@/lib/perf/enabled";
import {
  clearPerfHistory,
  discardActivePerfTrace,
  initPerfTraceStore,
} from "@/lib/perf/trace-store";

/** The URL flag requests a local HUD. Only a fresh admin check may display,
 * log or persist it. Ordinary visits do not incur an extra HTTP request. */
export function usePerfInspector(requested: boolean, sessionId?: string | null) {
  const [authorized, setAuthorized] = useState<string | null>(null);

  useEffect(() => {
    setAuthorized(null);
    if (!requested || !sessionId) return;

    const controller = new AbortController();
    const { signal } = controller;

    void fetch("/api/admin/performance", { method: "HEAD", cache: "no-store", signal })
      .then((response) => response.status === 204)
      .catch(() => false)
      .then((allow) => {
        if (signal.aborted) return;
        if (!allow) {
          setPerfEnabled(false);
          clearPerfHistory();
          if (!isPerfReportingAllowed()) {
            stopPerfObservers();
            discardActivePerfTrace();
          }

          return;
        }
        setPerfInspectorAllowed(true);
        initPerfTraceStore();
        setAuthorized(sessionId);
      });

    return () => {
      controller.abort();
      setPerfInspectorAllowed(false);
    };
  }, [requested, sessionId]);

  return requested && Boolean(sessionId) && authorized === sessionId;
}
