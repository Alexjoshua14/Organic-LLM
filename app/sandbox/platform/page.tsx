"use client";

import { Suspense } from "react";

import Page from "@/components/layout/page";
import { PlatformExplorer } from "@/components/sandbox/platform-explorer";

function PlatformExplorerFallback() {
  return (
    <div className="flex h-full items-center justify-center p-inset-xl text-sm text-muted-foreground">
      Loading platform explorer…
    </div>
  );
}

export default function SandboxPlatformPage() {
  return (
    <Page className="!items-stretch !justify-stretch h-full">
      <div className="flex h-full w-full max-w-full flex-col overflow-hidden">
        <Suspense fallback={<PlatformExplorerFallback />}>
          <PlatformExplorer />
        </Suspense>
      </div>
    </Page>
  );
}
