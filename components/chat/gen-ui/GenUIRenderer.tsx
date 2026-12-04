"use client";

import { useMemo } from "react";
import { toast } from "sonner";

import { PromptField } from "./blocks/PromptField";
import { useGenUIChatActions, type GenUIChatActions } from "./chat-actions";
import { CompositionView, type CompositionDensity } from "./CompositionView";
import { GenUIFallbackMarkdown } from "./GenUIFallbackMarkdown";
import { GEN_UI_REGISTRY } from "./registry";

import {
  extractGenUIBlockFromToolOutput,
  safeParseGenUIChatBlock,
  type GenUIBlock,
} from "@/lib/schemas/gen-ui";
import { cn } from "@/lib/utils";

type GenUIRendererProps = {
  /** Raw tool output or block object. */
  data: unknown;
  messageId?: string;
  compositionDensity?: CompositionDensity;
};

function sendOrToast(actions: GenUIChatActions, text: string) {
  actions.send(text).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : "Couldn’t send that prompt.");
  });
}

function renderBlock(block: GenUIBlock, partial: boolean, actions: GenUIChatActions | null) {
  // A prompt field in a chat sends its draft as the next message. Only complete blocks act.
  if (block.type === "prompt-field" && actions && !partial) {
    return (
      <div className="not-prose">
        <PromptField block={block} onUse={(text) => sendOrToast(actions, text)} />
      </div>
    );
  }

  const { Component } = GEN_UI_REGISTRY[block.type];

  return (
    <div className={cn("not-prose", partial && "opacity-95")}>
      <Component block={block} partial={partial} />
    </div>
  );
}

export function GenUIRenderer({ data, messageId, compositionDensity }: GenUIRendererProps) {
  const actions = useGenUIChatActions();
  // Schema validation walks the whole block; redo it only when the tool output changes.
  const { raw, parsed } = useMemo(() => {
    const raw = extractGenUIBlockFromToolOutput(data);

    return { raw, parsed: safeParseGenUIChatBlock(raw) };
  }, [data]);

  if (parsed.ok) {
    if (parsed.block.type === "composition") {
      return (
        <div className="not-prose">
          <CompositionView block={parsed.block} density={compositionDensity} />
        </div>
      );
    }

    return renderBlock(parsed.block, parsed.hadPartialFailures, actions);
  }

  return <GenUIFallbackMarkdown messageId={messageId} raw={parsed.partial ?? raw} />;
}
