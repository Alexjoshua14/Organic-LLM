"use client";

import { useReportWebVitals } from "next/web-vitals";
import { useEffect, useRef, useState } from "react";

import { usePerfConsent } from "./use-perf-consent";

import { isPerfReportingAllowed } from "@/lib/perf/enabled";
import { perfRouteTemplate } from "@/lib/perf/events";
import { documentReporter } from "@/lib/perf/vitals";

type Reporter = ReturnType<typeof documentReporter>;

function ObserveDocument({ report }: { report: Reporter }) {
  useReportWebVitals(report);

  return null;
}

/** Install once, only for a document initially opened with reporting permission.
 * A new opt-in covers subsequent journeys, never the signed-out part of a visit. */
export function PerfWebVitals({ isLoaded, signedIn }: { isLoaded: boolean; signedIn: boolean }) {
  const consent = usePerfConsent();
  const [report, setReport] = useState<Reporter>();
  const eligible = useRef(true);
  const initial = useRef<string | undefined>(undefined);

  useEffect(() => {
    initial.current ??= window.location.pathname;
    if (!isLoaded || !eligible.current) return;
    if (!signedIn || !["loading", "on"].includes(consent)) {
      eligible.current = false;
      setReport(undefined);

      return;
    }
    if (!isPerfReportingAllowed()) return;
    const route = perfRouteTemplate(initial.current);

    setReport(() => documentReporter(route));
    eligible.current = false;
  }, [isLoaded, signedIn, consent]);

  return report && signedIn ? <ObserveDocument report={report} /> : null;
}
