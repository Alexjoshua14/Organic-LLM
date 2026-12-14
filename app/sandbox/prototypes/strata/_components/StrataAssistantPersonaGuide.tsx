"use client";

import { Info } from "lucide-react";
import { useCallback, useState } from "react";
import dynamic from "next/dynamic";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/third-party/ui/tooltip";
import { STRATA_ASSISTANT_PERSONA_GUIDE_SECTIONS } from "@/lib/strata/assistant-persona-guide";
import { cn } from "@/lib/utils";

const ChatMessageMarkdown = dynamic(() =>
  import("@/components/chat/chat-message-markdown").then((module) => module.ChatMessageMarkdown)
);
const TOOLTIP_HINT = "Learn how a persona shapes the assistant’s tone, model and tools.";

export type StrataAssistantPersonaGuideProps = {
  className?: string;
};

export function StrataAssistantPersonaGuide({ className }: StrataAssistantPersonaGuideProps) {
  const [open, setOpen] = useState(false);

  const handleOpenGuide = useCallback(() => {
    setOpen(true);
  }, []);

  return (
    <div className={cn("flex items-center justify-end gap-1.5", className)}>
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="inline-flex organic-focus organic-lumen-interactive size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
            aria-label="Open Strata assistant persona guide"
            onClick={handleOpenGuide}
          >
            <Info className="size-4" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-pretty">
          {TOOLTIP_HINT}
        </TooltipContent>
      </Tooltip>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-5/6 max-w-2xl gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="border-b border-border px-6 py-4 text-left">
            <DialogTitle>Strata assistant persona</DialogTitle>
            <DialogDescription>
              How persona settings affect the page assistant and what stays unchanged in your
              sources.
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-col sm:flex-row">
            <nav
              aria-label="Guide sections"
              className="hidden w-44 shrink-0 space-y-stack-sm border-r border-border/50 p-inset-md sm:block"
            >
              {STRATA_ASSISTANT_PERSONA_GUIDE_SECTIONS.map((section) => (
                <button
                  key={section.id}
                  className="organic-focus organic-lumen-interactive block min-h-11 w-full rounded-lg px-inset-sm text-left text-sm text-muted-foreground hover:text-foreground"
                  type="button"
                  onClick={() =>
                    document.getElementById(section.id)?.scrollIntoView({ block: "start" })
                  }
                >
                  {section.title}
                </button>
              ))}
            </nav>
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
              <div className="prose prose-sm dark:prose-invert max-w-none">
                {STRATA_ASSISTANT_PERSONA_GUIDE_SECTIONS.map((section) => {
                  const HeadingTag = section.level === 1 ? "h2" : "h3";

                  return (
                    <section
                      key={section.id}
                      id={section.id}
                      className="scroll-mt-4 border-b border-border/60 pb-6 last:border-b-0 last:pb-0"
                    >
                      <HeadingTag
                        className={cn(
                          "font-semibold tracking-tight text-foreground",
                          section.level === 1 ? "text-base" : "text-sm"
                        )}
                      >
                        {section.title}
                      </HeadingTag>
                      <div className="mt-2">
                        <ChatMessageMarkdown
                          content={section.bodyMarkdown}
                          id={`${section.id}-body`}
                          wrapCodeBlocks
                        />
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
