"use client";

import type { StrataPageWithSections } from "@/lib/schemas/strata";
import type { PersistRecording } from "@/lib/strata/narration";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Headphones } from "lucide-react";

import { StrataReader } from "./StrataReader";

import { getGenerationContext } from "@/lib/strata/editor-document";
import { Button } from "@/components/third-party/ui/button";

const Narration = dynamic(
  () => import("../StrataElaboratedTTSBar").then((m) => m.StrataNarration),
  {
    loading: () => (
      <p role="status" className="text-sm text-muted-foreground">
        Opening audio…
      </p>
    ),
  }
);

export function StrataSynthesisTab({
  pageId,
  ownerId,
  sections,
  isGenerating,
  onPersistElaboratedJson,
  onOpenSources,
  hasSources,
  changed,
}: {
  pageId: string;
  ownerId: string;
  sections: StrataPageWithSections["sections"];
  isGenerating: boolean;
  onPersistElaboratedJson: PersistRecording;
  onOpenSources: () => void;
  hasSources: boolean;
  changed: boolean;
}) {
  const [listening, setListening] = useState(false);
  const { content, contentJson } = sections.elaborated;
  const narration = {
    disabled: isGenerating,
    markdown: content,
    contentJson,
    onPersist: onPersistElaboratedJson,
  };

  return (
    <StrataReader
      label="Synthesis"
      markdown={content}
      action={
        <Button
          variant={listening ? "outline" : "ghost"}
          className="min-h-11 rounded-full"
          aria-expanded={listening}
          aria-label="Listen"
          onClick={() => setListening((value) => !value)}
        >
          <Headphones aria-hidden />
          <span className="hidden @lg/reader:inline">Listen</span>
        </Button>
      }
      empty={
        isGenerating ? (
          "Composing your synthesis…"
        ) : (
          <>
            <p>
              {hasSources
                ? "Choose Generate to turn your sources into a refined draft and a synthesis."
                : "Start with a note, a link or a file. Strata will keep the originals alongside your synthesis."}
            </p>
            <Button variant="outline" className="min-h-11 rounded-full" onClick={onOpenSources}>
              Open sources
            </Button>
          </>
        )
      }
    >
      {changed && (
        <p className="mx-auto max-w-prose pt-inset-lg text-sm leading-relaxed text-muted-foreground">
          This synthesis is from an earlier draft. Choose Update to include your latest changes.
        </p>
      )}
      {listening && (
        <div className="mx-auto max-w-prose space-y-stack-sm pt-inset-md">
          <Narration
            key={getGenerationContext(sections.raw_text)?.lastGeneratedAt}
            {...narration}
            pageId={pageId}
            ownerId={ownerId}
          />
        </div>
      )}
    </StrataReader>
  );
}
