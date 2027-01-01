"use client";

import type { ChoiceSource } from "@/lib/chat/gen-ui-choice";
import type { StrataHost } from "./blocks/StrataPage";

import { useMemo } from "react";
import { toast } from "sonner";

import { PromptField } from "./blocks/PromptField";
import { useGenUIChatActions, type GenUIChatActions } from "./chat-actions";
import { CompositionView, type CompositionDensity } from "./CompositionView";
import { GenUIFallbackMarkdown } from "./GenUIFallbackMarkdown";
import { type ChoiceInteraction, useChoiceInteraction } from "./choice-context";
import { GEN_UI_REGISTRY } from "./registry";

import {
  extractGenUIBlockFromToolOutput,
  safeParseGenUIChatBlock,
  type GenUIBlock,
} from "@/lib/schemas/gen-ui";
import { isStrataBlockType } from "@/lib/schemas/gen-ui/strata-page";
import { cn } from "@/lib/utils";

type GenUIRendererProps = {
  /** Raw tool output or block object. */
  data: unknown;
  messageId?: string;
  compositionDensity?: CompositionDensity;
  choiceSource?: ChoiceSource;
  choice?: ChoiceInteraction;
  /** Supplied by a private Stage or the synthetic gallery, never taken from the block. */
  strataHost?: StrataHost;
};

function sendOrToast(actions: GenUIChatActions, text: string) {
  actions.send(text).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : "Couldn’t send that prompt.");
  });
}

function renderBlock(
  block: GenUIBlock,
  partial: boolean,
  actions: GenUIChatActions | null,
  choice?: ChoiceInteraction,
  strataHost?: StrataHost
) {
  // A prompt field in a chat sends its draft as the next message. Only complete blocks act.
  if (block.type === "prompt-field" && actions && !partial) {
    return (
      <div className="not-prose">
        <PromptField block={block} onUse={(text) => sendOrToast(actions, text)} />
      </div>
    );
  }

  const { Component } = GEN_UI_REGISTRY[block.type];
  const embeddedStrata = isStrataBlockType(block.type) && !!strataHost;

  return (
    <div
      data-strata-piece={embeddedStrata ? "" : undefined}
      className={cn(
        // A hosted document owns its own Markdown typography. A not-prose
        // ancestor would disable it for the whole reader and editor.
        embeddedStrata ? "h-full min-h-0" : "not-prose",
        partial && "opacity-95",
        block.type === "choice" && "empty:hidden"
      )}
    >
      <Component block={block} partial={partial} choice={choice} strataHost={strataHost} />
    </div>
  );
}

function RenderChoice({
  block,
  source,
  choice,
  messageId,
}: {
  block: Extract<GenUIBlock, { type: "choice" }>;
  source?: ChoiceSource;
  choice?: ChoiceInteraction;
  messageId?: string;
}) {
  const liveChoice = useChoiceInteraction(source);
  const interaction = choice ?? liveChoice;

  return interaction ? (
    renderBlock(block, false, null, interaction)
  ) : (
    <GenUIFallbackMarkdown messageId={messageId} raw={block} />
  );
}

export function GenUIRenderer({
  data,
  messageId,
  compositionDensity,
  choiceSource,
  choice,
  strataHost,
}: GenUIRendererProps) {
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

    return parsed.block.type === "choice" ? (
      <RenderChoice
        block={parsed.block}
        source={choiceSource}
        choice={choice}
        messageId={messageId}
      />
    ) : (
      renderBlock(parsed.block, parsed.hadPartialFailures, actions, undefined, strataHost)
    );
  }

  return <GenUIFallbackMarkdown messageId={messageId} raw={parsed.partial ?? raw} />;
}
