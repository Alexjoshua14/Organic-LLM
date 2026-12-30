"use client";

import Link from "next/link";

import { StageView } from "@/components/stage/stage";
import { useStageDemo } from "@/components/stage/use-stage-demo";
import { pageTopBarInsets } from "@/lib/layout/nav-chrome";
import { STAGE_DEMO_SCENES } from "@/lib/stage/demo/scenes";
import { cn } from "@/lib/utils";

export function StageDemo() {
  const stage = useStageDemo();

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Keep the scenes between the corner controls in the band Stage already reserves. */}
      <nav
        aria-label="Demo scenes"
        className={cn(
          "absolute inset-x-0 top-0 z-10 flex h-16 items-center gap-2 overflow-x-auto whitespace-nowrap text-sm [scrollbar-width:none]",
          pageTopBarInsets
        )}
      >
        <Link
          className="shrink-0 pr-2 text-muted-foreground transition-colors hover:text-foreground"
          href="/sandbox/prototypes"
        >
          &larr; Prototypes
        </Link>
        {STAGE_DEMO_SCENES.map((scene) => (
          <button
            key={scene.id}
            aria-pressed={stage.scene === scene.id}
            className="shrink-0 rounded-full border border-border/60 px-3 py-1 text-muted-foreground transition-colors hover:text-foreground aria-pressed:text-foreground"
            type="button"
            onClick={() => stage.show(scene.id)}
          >
            {scene.label}
          </button>
        ))}
      </nav>
      <StageView scripted stage={stage} />
    </div>
  );
}
