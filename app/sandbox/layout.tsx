import { Suspense, type ReactNode } from "react";

import { SandboxVisitTracker } from "./_components/sandbox-visit-tracker";

export default function SandboxLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Suspense fallback={null}>
        <SandboxVisitTracker />
      </Suspense>
    </>
  );
}
