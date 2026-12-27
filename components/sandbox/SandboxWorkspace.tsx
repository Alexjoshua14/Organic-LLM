import type { ReactNode } from "react";

/** The page owns scrolling. Keep the composer in flow so the last result can scroll clear of it. */
export function SandboxWorkspace({
  sidebar,
  children,
  composer,
}: {
  sidebar: ReactNode;
  children: ReactNode;
  composer: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-stack-md @4xl:flex-row @4xl:gap-6 @6xl:gap-8">
      <aside className="min-w-0 @4xl:w-60 @4xl:shrink-0 @6xl:w-72">{sidebar}</aside>
      <section className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col">
        <div className="flex-1 space-y-stack-lg wrap-anywhere">{children}</div>
        <footer className="scroll-area-safe-bottom sticky bottom-0 z-10 bg-linear-to-t from-background via-background to-transparent pt-stack-xl">
          {composer}
        </footer>
      </section>
    </div>
  );
}
