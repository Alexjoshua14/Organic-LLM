import { createRoot } from "react-dom/client";
import { useState } from "react";

import { PerfWebVitals } from "@/components/perf/perf-web-vitals";
import { usePerfConsent } from "@/components/perf/use-perf-consent";
import { usePerfSession } from "@/hooks/use-perf-session";
import { setPerfConsent } from "@/lib/perf/consent";

const userId = "synthetic-document";
history.replaceState(null, "", "/sandbox/arcadia/synthetic-thread");
function Document() {
  usePerfSession({ isLoaded: true, isSignedIn: true, pathname: location.pathname, userId });
  const state = usePerfConsent();
  const [interacted, setInteracted] = useState(false);

  return (
    <>
      <PerfWebVitals isLoaded signedIn />
      <div data-testid="spacer" />
      <h1>Test document</h1>
      <p>{state}</p>
      <button
        type="button"
        onClick={() => {
          history.pushState(null, "", "/settings");
          setInteracted(true);
        }}
      >
        Move to settings
      </button>
      {interacted && <p>Moved</p>}
      <button type="button" onClick={() => void setPerfConsent(false)}>
        Stop sharing
      </button>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Document />);
