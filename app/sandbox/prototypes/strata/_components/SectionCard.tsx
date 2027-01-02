import type { ReactNode } from "react";

import { useStrataGlass } from "./strata-shell/strata-embed";

import { cn } from "@/lib/utils";

export function SectionCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  const surface = useStrataGlass();

  return (
    <section
      className={cn(
        surface,
        "flex min-w-0 flex-col gap-stack-lg rounded-2xl p-inset-lg sm:p-inset-xl"
      )}
    >
      <header className="space-y-stack-xs">
        <h2 className="text-lg font-medium tracking-tight">{title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{subtitle}</p>
      </header>
      {children}
    </section>
  );
}
