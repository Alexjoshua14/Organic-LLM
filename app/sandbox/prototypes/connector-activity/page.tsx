import type { Metadata } from "next";

import { ConnectorActivityFixtures } from "./connector-activity-fixtures";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Connector activity"),
};

export default function ConnectorActivityPrototypePage() {
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-xl px-inset-lg py-stack-3xl">
        <ConnectorActivityFixtures />
      </div>
    </main>
  );
}
