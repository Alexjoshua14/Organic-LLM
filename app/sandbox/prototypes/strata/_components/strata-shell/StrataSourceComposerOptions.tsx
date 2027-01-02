"use client";

import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { useStrataGlass } from "./strata-embed";

import { glass } from "@/components/design-system/primitives";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/third-party/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { StrataAssistantPersonaGuide } from "@/app/sandbox/prototypes/strata/_components/StrataAssistantPersonaGuide";
import { Button } from "@/components/third-party/ui/button";
import { Switch } from "@/components/design-system/switch";
import { cn } from "@/lib/utils";
import {
  buildStrataAssistantPersonaInspectorSnapshot,
  getStrataAssistantPersona,
  listStrataAssistantPersonas,
  type StrataAssistantPersonaId,
  type StrataAssistantPersonaInspectorSnapshot,
  type StrataAssistantToolDefaults,
} from "@/lib/personas/strata-assistant";

const ChatMessageMarkdown = dynamic(() =>
  import("@/components/chat/chat-message-markdown").then((module) => module.ChatMessageMarkdown)
);

/** Escape `|` so GFM table cells stay single-column. */
function mdTableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Fence length strictly longer than any run of backticks in `body`. */
function fencedCodeBlock(body: string, lang: "json" | "text"): string {
  let maxRun = 0;
  let run = 0;

  for (const ch of body) {
    if (ch === "`") {
      run += 1;
      maxRun = Math.max(maxRun, run);
    } else {
      run = 0;
    }
  }
  const tick = "`".repeat(Math.max(3, maxRun + 1));

  return `${tick}${lang}\n${body}\n${tick}`;
}

function blockquoteMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line.replace(/^(\s*)>/gm, "$1\\>")}`)
    .join("\n");
}

function buildPersonaInspectorMarkdown(s: StrataAssistantPersonaInspectorSnapshot): string {
  const t = s.defaultToolDefaults;
  const tableRows = [
    `| Field | Value |`,
    `| --- | --- |`,
    `| **Persona id** | \`${mdTableCell(s.id)}\` |`,
    `| **Short label** | ${mdTableCell(s.shortLabel)} |`,
    `| **Default model (name)** | ${mdTableCell(s.defaultModel.name)} |`,
    `| **Default model id** | \`${mdTableCell(s.defaultModel.id)}\` |`,
    `| **Tool: memory** | ${t.toolMemory ? "on" : "off"} |`,
    `| **Tool: web search** | ${t.toolWebSearch ? "on" : "off"} |`,
    `| **Tool: message search** | ${t.toolMessageSearch ? "on" : "off"} |`,
    `| **Tool: knowledge (stub)** | ${t.toolKnowledgeSearch ? "on" : "off"} |`,
  ].join("\n");

  return [
    "## System prompt augmentation",
    "",
    "Merged on the server after the base chat system prompt and Strata page grounding.",
    "",
    fencedCodeBlock(s.systemPromptAugmentation, "text"),
    "",
    "## Model and tool defaults",
    "",
    "Structured view of the same fields embedded in the JSON block below.",
    "",
    tableRows,
    "",
    "## Routing",
    "",
    "How this persona is wired into the Strata page assistant request.",
    "",
    blockquoteMarkdown(s.routingNote),
    "",
    "## Machine-readable JSON",
    "",
    "Full snapshot (includes augmentation again) for copy/paste or diffing.",
    "",
    fencedCodeBlock(JSON.stringify(s, null, 2), "json"),
    "",
  ].join("\n");
}

const tools = [
  ["toolMemory", "Memory"],
  ["toolWebSearch", "Web search"],
  ["toolMessageSearch", "Message history"],
  ["toolKnowledgeSearch", "Knowledge graph"],
] as const;

export function StrataSourceComposerOptions({
  assistantSession,
}: {
  assistantSession: StrataPageAssistantSession;
}) {
  const surface = useStrataGlass();
  const personas = listStrataAssistantPersonas();
  const activePersona = getStrataAssistantPersona(assistantSession.personaId);
  const [inspectorPersonaId, setInspectorPersonaId] = useState<StrataAssistantPersonaId | null>(
    null
  );

  const inspectorSnapshot = useMemo(
    () =>
      inspectorPersonaId ? buildStrataAssistantPersonaInspectorSnapshot(inspectorPersonaId) : null,
    [inspectorPersonaId]
  );

  const inspectorMarkdown = useMemo(
    () => (inspectorSnapshot ? buildPersonaInspectorMarkdown(inspectorSnapshot) : ""),
    [inspectorSnapshot]
  );

  const persistPersona = (id: StrataAssistantPersonaId) => {
    assistantSession.setPersonaId(id);
    const defaults = getStrataAssistantPersona(id).getDefaultToolDefaults();

    assistantSession.persistComposerSettingsPatch({
      assistantPersonaId: id,
      toolMemory: defaults.toolMemory,
      toolWebSearch: defaults.toolWebSearch,
      toolMessageSearch: defaults.toolMessageSearch,
      toolKnowledgeSearch: defaults.toolKnowledgeSearch,
    });
  };

  const persistTools = (patch: Partial<typeof assistantSession.tools>) => {
    assistantSession.setTools(patch);
    assistantSession.persistComposerSettingsPatch(patch);
  };

  const toggleTool = (key: keyof StrataAssistantToolDefaults) => {
    persistTools({ [key]: !assistantSession.tools[key] });
  };

  const copyInspectorJson = async () => {
    if (!inspectorSnapshot) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(inspectorSnapshot, null, 2));
      toast.success("Copied persona inspection JSON");
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  return (
    <section className={cn(surface, "space-y-stack-lg rounded-2xl p-inset-lg sm:p-inset-xl")}>
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <h2 className="text-lg font-medium tracking-tight">Page assistant</h2>
        <div className="flex items-center gap-inline-sm">
          <Button
            variant="ghost"
            className="min-h-11 rounded-full text-sm text-muted-foreground"
            onClick={() => setInspectorPersonaId(activePersona.id)}
          >
            Inspect {activePersona.shortLabel}
          </Button>
          <StrataAssistantPersonaGuide />
        </div>
      </div>
      <div className="space-y-stack-sm">
        <div role="group" aria-label="Assistant persona" className="flex flex-wrap gap-inline-sm">
          {personas.map((p) => (
            <ContextMenu key={p.id}>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    "organic-focus organic-lumen-interactive min-h-11 rounded-full border px-inset-lg text-sm font-medium",
                    assistantSession.personaId === p.id
                      ? "border-transparent bg-foreground text-background"
                      : "border-border/60 text-muted-foreground hover:text-foreground"
                  )}
                  aria-pressed={assistantSession.personaId === p.id}
                  onClick={() => persistPersona(p.id)}
                >
                  {p.shortLabel}
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent className="min-w-44">
                <ContextMenuItem onSelect={() => setInspectorPersonaId(p.id)}>
                  Inspect persona…
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onSelect={() => {
                    void (async () => {
                      try {
                        await navigator.clipboard.writeText(
                          JSON.stringify(
                            buildStrataAssistantPersonaInspectorSnapshot(p.id),
                            null,
                            2
                          )
                        );
                        toast.success("Copied", {
                          description: `${p.shortLabel} inspection JSON`,
                        });
                      } catch {
                        toast.error("Could not copy");
                      }
                    })();
                  }}
                >
                  Copy inspection JSON
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ))}
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Changing the assistant resets its model and tool preferences.
        </p>
      </div>
      <div
        className="grid gap-x-inline-lg gap-y-stack-sm border-t border-border/50 pt-inset-md @xl:grid-cols-2"
        role="group"
        aria-label="Assistant tools"
      >
        {tools.map(([key, label]) => (
          <div key={key} className="flex min-h-11 items-center justify-between gap-inline-md">
            <label className="text-sm" htmlFor={key}>
              {label}
            </label>
            <Switch
              id={key}
              aria-label={label}
              isSelected={assistantSession.tools[key]}
              onValueChange={() => toggleTool(key)}
            />
          </div>
        ))}
      </div>
      <Dialog
        open={inspectorPersonaId !== null}
        onOpenChange={(open) => {
          if (!open) setInspectorPersonaId(null);
        }}
      >
        <DialogContent className="max-h-5/6 max-w-lg gap-0 overflow-hidden p-0 sm:max-w-2xl">
          {inspectorSnapshot ? (
            <>
              <DialogHeader className="border-b border-border/50 px-6 pb-4 pt-5 pr-14 text-left">
                <p className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Strata · Persona inspector
                </p>
                <DialogTitle className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-foreground">
                  {inspectorSnapshot.label}
                </DialogTitle>
                <DialogDescription className="mt-2 space-y-1 text-left text-sm leading-snug text-muted-foreground">
                  <span className="font-mono text-xs text-foreground/85">
                    [{inspectorSnapshot.id}]
                  </span>
                  <span className="mx-1.5 text-border">·</span>
                  <span>{inspectorSnapshot.shortLabel}</span>
                  <span className="mt-1 block text-xs text-muted-foreground/90">
                    Sections below follow a fixed snapshot shape: augmentation text, a table of
                    model and tool defaults, routing notes, then full JSON.
                  </span>
                </DialogDescription>
              </DialogHeader>
              <div className="min-h-0 max-h-96 overflow-y-auto px-6 py-5">
                <div
                  className={cn(
                    "prose prose-sm max-w-none dark:prose-invert",
                    "prose-headings:scroll-mt-4 prose-h2:mb-2 prose-h2:mt-6 prose-h2:border-b prose-h2:border-border/50 prose-h2:pb-1.5 prose-h2:text-base prose-h2:font-semibold prose-h2:tracking-tight prose-h2:first:mt-0",
                    "prose-p:leading-relaxed prose-p:text-muted-foreground",
                    "prose-blockquote:border-l-primary/40 prose-blockquote:text-muted-foreground",
                    "prose-table:block prose-table:w-full prose-table:text-xs prose-table:leading-snug",
                    "prose-th:border prose-th:border-border/60 prose-th:bg-muted/40 prose-th:px-2 prose-th:py-1.5 prose-th:font-medium",
                    "prose-td:border prose-td:border-border/50 prose-td:px-2 prose-td:py-1.5",
                    "prose-pre:bg-transparent prose-pre:p-0 prose-pre:shadow-none"
                  )}
                >
                  <ChatMessageMarkdown
                    content={inspectorMarkdown}
                    id={`persona-inspector-${inspectorSnapshot.id}`}
                    wrapCodeBlocks
                  />
                </div>
                <button
                  type="button"
                  className={cn(
                    glass({ opaque: true }),
                    "organic-focus organic-lumen-interactive not-prose mt-stack-lg min-h-11 w-full rounded-xl px-inset-md text-sm font-medium"
                  )}
                  onClick={() => void copyInspectorJson()}
                >
                  Copy full inspection JSON
                </button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
