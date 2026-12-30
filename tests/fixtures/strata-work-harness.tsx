import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { StrataPageClient } from "@/app/sandbox/prototypes/strata/_components/StrataPageClient";
import { StrataBrowser } from "@/app/sandbox/prototypes/strata/_components/StrataBrowser";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";

const ownerId = "00000000-0000-4000-8000-000000000001";
const home = "/sandbox/prototypes/strata";

function Harness() {
  const [path, setPath] = useState(() => location.hash.slice(1) || home);
  useEffect(() => {
    const route = () => setPath(location.hash.slice(1) || home);
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  const id = path.slice(home.length + 1);

  return (
    <div className="h-dvh">
      {id ? (
        <StrataPageClient
          key={id}
          dbAvailable={false}
          initialData={buildStrataPageDefaults(id, "Opening", ownerId)}
        />
      ) : (
        <main className="mx-auto max-w-5xl p-inset-xl">
          <StrataBrowser dbAvailable={false} pages={[]} ownerId={ownerId} />
        </main>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
