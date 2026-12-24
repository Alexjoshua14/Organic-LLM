import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { StrataSourceTab } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceTab";
import { useStrataDocument } from "@/app/sandbox/prototypes/strata/_components/strata-shell/useStrataDocument";
import { createLocalStrataPage, getLocalStrataPage } from "@/lib/strata/local-store";

/** The real Source tab over the real save queue, on a page kept on this device. No server. */
function Page({ initial }: { initial: StrataPageWithSections }) {
  const { documentData, setSections, status } = useStrataDocument(initial, true);
  const [selected, setSelected] = useState<string>();

  return (
    <div className="flex h-dvh flex-col p-inset-md">
      <p data-testid="status">{status.message}</p>
      <StrataSourceTab
        localOnlyMode
        reduceMotion
        pageId={initial.page.id}
        sections={documentData.sections}
        selected={selected}
        setSections={setSections}
        setSelected={setSelected}
        sourceDocLayout="raw"
      />
    </div>
  );
}

function App() {
  const [initial, setInitial] = useState<StrataPageWithSections | null>(null);

  useEffect(() => {
    void (async () => {
      const id = localStorage.getItem("harness:page");
      const stored = id ? await getLocalStrataPage(id) : null;

      if (stored) return setInitial(stored);
      const created = await createLocalStrataPage("Tide pools");

      localStorage.setItem("harness:page", created.page.id);
      setInitial(created);
    })();
  }, []);

  return initial && <Page initial={initial} />;
}

createRoot(document.getElementById("root")!).render(<App />);
