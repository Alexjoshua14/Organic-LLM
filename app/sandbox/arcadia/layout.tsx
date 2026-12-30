import type { ReactNode } from "react";

import { ArcadiaPersistentHost } from "./_components/multitask-host";

import Page from "@/components/layout/page";
import { readArcadiaMultiagentDefault } from "@/lib/core-input/server-settings";

/**
 * The multiagent board lives here, above `[slug]`, so switching to a subagent's thread swaps only
 * the thread. Each thread page tells the host about itself with `ArcadiaThreadMeta`.
 */
export default async function ArcadiaLayout({ children }: { children: ReactNode }) {
  // The layout can't see the thread, but new threads are created with the user's default, so
  // rendering that before the thread reports in makes the server's first paint match.
  const defaultMultitaskView = await readArcadiaMultiagentDefault();

  return (
    <Page>
      <ArcadiaPersistentHost defaultMultitaskView={defaultMultitaskView}>
        {children}
      </ArcadiaPersistentHost>
    </Page>
  );
}
