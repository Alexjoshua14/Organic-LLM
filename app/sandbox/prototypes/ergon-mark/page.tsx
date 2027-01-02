import { ArrowRight, ListTodo } from "lucide-react";

import { DEFAULT_ERGON_MARK, ErgonMark } from "@/components/ergon/ErgonMark";

const options = {
  arc: "A tilted e opens toward a single point of completion.",
  fold: "One continuous line folds back and moves forward.",
  rise: "Two rising paths trace the handoff from intent to action.",
  legacy: "Original checklist for comparison.",
};

const sizes = [
  ["12", "size-3"],
  ["14", "size-3.5"],
  ["16", "size-4"],
] as const;

function Specimen({ variant }: { variant: keyof typeof options }) {
  function mark(className: string) {
    return variant === "legacy" ? (
      <ListTodo aria-hidden className={className} />
    ) : (
      <ErgonMark className={className} variant={variant} />
    );
  }

  return (
    <div className="rounded-xl border border-border bg-background p-inset-lg text-foreground">
      <div className="flex items-center justify-between gap-inline-lg">
        {mark("size-12")}
        <div className="flex items-end gap-inline-lg">
          {sizes.map(([label, size]) => (
            <div key={label} className="flex flex-col items-center gap-stack-sm">
              {mark(size)}
              <span className="font-mono text-2xs text-muted-foreground">{label}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="my-stack-lg space-y-stack-xs border-y border-border py-stack-md">
        <p className="inline-flex items-center gap-inline-xs text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          {mark("size-3.5 text-accent")}
          Ergon
        </p>
        <p className="text-base font-semibold leading-snug">Review the first prototype</p>
        <p className="text-xs text-muted-foreground">ATLAS-4 · In progress</p>
      </div>
      <div className="flex flex-wrap items-center gap-inline-sm text-xs font-medium">
        <span className="text-muted-foreground">Organic Agent</span>
        <ArrowRight aria-hidden className="size-3 text-muted-foreground" />
        <span className="inline-flex items-center gap-inline-sm font-semibold">
          {mark("size-3.5 text-accent")}
          Ergon
        </span>
      </div>
    </div>
  );
}

export default function ErgonMarkPage() {
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-stack-3xl px-inset-lg py-stack-3xl">
        <h1 className="text-2xl font-semibold">Ergon mark</h1>
        {(Object.keys(options) as (keyof typeof options)[]).map((variant) => (
          <section key={variant} className="space-y-stack-md">
            <h2 className="font-semibold capitalize">
              {variant}
              {variant === DEFAULT_ERGON_MARK && (
                <span className="text-muted-foreground"> · Default</span>
              )}
            </h2>
            <p className="text-sm text-muted-foreground">{options[variant]}</p>
            <div className="grid gap-inline-md sm:grid-cols-2">
              {["light", "dark"].map((theme) => (
                <div key={theme} className={theme}>
                  <Specimen variant={variant} />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
