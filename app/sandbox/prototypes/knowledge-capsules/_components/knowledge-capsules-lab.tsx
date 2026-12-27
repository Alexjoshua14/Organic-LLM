"use client";

import type { ReactNode } from "react";

import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { CAPSULE_FIXTURES } from "../_lib/fixtures";

import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { Button } from "@/components/third-party/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/third-party/ui/select";
import { Textarea } from "@/components/third-party/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/third-party/ui/tooltip";
import { CHAT_TITLE_SYSTEM } from "@/lib/llm/chat-title-system";
import {
  KNOWLEDGE_CAPSULE_SLOT_MAX_WORDS,
  KNOWLEDGE_CAPSULE_SUMMARIZER_SYSTEM,
  KNOWLEDGE_CAPSULE_TITLE_MAX_WORDS,
  KNOWLEDGE_CAPSULE_TITLE_SYSTEM,
  parseKnowledgeCapsuleTitle,
  type KnowledgeCapsuleParseResult,
} from "@/lib/llm/knowledge-capsule-title-grammar";
import { cn } from "@/lib/utils";

type LivePreview = {
  mode: "generate" | "parseOnly";
  capsule: KnowledgeCapsuleParseResult;
  legacyTitle?: string | null;
  error?: string;
};

const SLOTS = ["action", "subject", "additional"] as const;

/**
 * Developer bench for knowledge-capsule thread titles. Up front: pick a summary, Generate, read
 * the title. Slots, raw output and prompts sit behind disclosures.
 */
export function KnowledgeCapsulesLab() {
  const [fixtureId, setFixtureId] = useState(CAPSULE_FIXTURES[0]?.id ?? "");
  const [summary, setSummary] = useState(CAPSULE_FIXTURES[0]?.summary ?? "");
  const [rawOutput, setRawOutput] = useState(CAPSULE_FIXTURES[0]?.rawModelOutput ?? "");
  const [includeLegacy, setIncludeLegacy] = useState(true);
  const [chrome, setChrome] = useState(false);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<LivePreview | null>(null);

  const fixture = useMemo(
    () => CAPSULE_FIXTURES.find((f) => f.id === fixtureId) ?? CAPSULE_FIXTURES[0],
    [fixtureId]
  );

  const offlineParse = useMemo(() => parseKnowledgeCapsuleTitle(rawOutput), [rawOutput]);
  const result = live?.capsule ?? offlineParse;

  const selectFixture = useCallback((id: string) => {
    const next = CAPSULE_FIXTURES.find((f) => f.id === id);

    if (!next) return;
    setFixtureId(id);
    setSummary(next.summary);
    setRawOutput(next.rawModelOutput);
    setLive(null);
  }, []);

  const runParseOnly = useCallback(async () => {
    setBusy(true);
    setLive(null);
    try {
      const res = await fetch("/api/prototypes/knowledge-capsules/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: summary || "parse-only",
          parseOnly: true,
          rawModelOutput: rawOutput,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: LivePreview;
        error?: string;
      } | null;

      if (!res.ok) {
        setLive({
          mode: "parseOnly",
          capsule: offlineParse,
          error: body?.error ?? `HTTP ${res.status}`,
        });

        return;
      }

      setLive({
        mode: "parseOnly",
        capsule: body?.data?.capsule ?? offlineParse,
      });
    } catch (err) {
      setLive({
        mode: "parseOnly",
        capsule: offlineParse,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  }, [offlineParse, rawOutput, summary]);

  const runGenerate = useCallback(async () => {
    setBusy(true);
    setLive(null);
    try {
      const res = await fetch("/api/prototypes/knowledge-capsules/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ summary, includeLegacy }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: {
          mode: "generate";
          capsule: KnowledgeCapsuleParseResult;
          legacyTitle?: string | null;
        };
        error?: string;
      } | null;

      if (!res.ok || !body?.data?.capsule) {
        setLive({
          mode: "generate",
          capsule: offlineParse,
          error: body?.error ?? `HTTP ${res.status}`,
        });

        return;
      }

      setLive({
        mode: "generate",
        capsule: body.data.capsule,
        legacyTitle: body.data.legacyTitle,
      });
      if (body.data.capsule.rawText) {
        setRawOutput(body.data.capsule.rawText);
      }
    } catch (err) {
      setLive({
        mode: "generate",
        capsule: offlineParse,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  }, [includeLegacy, offlineParse, summary]);

  return (
    <Page
      className="items-stretch justify-start overflow-hidden"
      liquidChromeBackground={chrome}
      transparentBackground={chrome}
    >
      {chrome ? <AdaptiveLiquidChrome dimIntensity={0.45} /> : null}

      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto">
        <PageContentFrame className="space-y-stack-3xl" maxWidth="2xl">
          <div className="space-y-stack-lg">
            <PageNavBack href="/sandbox/prototypes">← Prototypes</PageNavBack>
            <div className="flex items-center justify-between gap-inline-sm">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                Knowledge capsules
              </h1>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button aria-label="Lab options" className="size-11" size="icon" variant="ghost">
                    <SlidersHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuCheckboxItem
                    checked={includeLegacy}
                    onCheckedChange={(checked) => setIncludeLegacy(checked === true)}
                  >
                    Compare legacy title
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem
                    checked={chrome}
                    onCheckedChange={(checked) => setChrome(checked === true)}
                  >
                    Liquid chrome
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <section aria-label="Input" className="space-y-stack-md">
            <Select value={fixtureId} onValueChange={selectFixture}>
              <SelectTrigger aria-label="Sample" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CAPSULE_FIXTURES.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Textarea
              aria-label="Conversation summary"
              className="min-h-28"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
            <Button
              className="min-h-11 w-full sm:w-auto"
              disabled={busy || !summary.trim()}
              onClick={() => void runGenerate()}
            >
              {busy ? "Generating…" : "Generate"}
            </Button>
          </section>

          <CapsuleResult
            error={live?.error}
            legacyTitle={live?.legacyTitle ?? null}
            result={result}
          />

          <div className="space-y-stack-sm">
            <Disclosure label="Details">
              <div className="space-y-stack-md">
                <dl className="grid grid-cols-3 gap-inline-sm">
                  {SLOTS.map((slot) => (
                    <div key={slot} className="min-w-0 rounded-lg bg-muted/40 p-inset-sm">
                      <dt className="text-2xs text-muted-foreground">{slot}</dt>
                      <dd className="truncate font-mono text-xs text-foreground">
                        {result.slots[slot] || "∅"}
                      </dd>
                    </div>
                  ))}
                </dl>
                {fixture?.note ? (
                  <p className="text-2xs text-muted-foreground">{fixture.note}</p>
                ) : null}
                {result.notes.length > 0 ? (
                  <ul className="list-disc space-y-stack-xs pl-inset-lg text-2xs text-muted-foreground">
                    {result.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : null}
                <Textarea
                  aria-label="Raw model output"
                  className="min-h-20 font-mono text-xs md:text-xs"
                  value={rawOutput}
                  onChange={(e) => setRawOutput(e.target.value)}
                />
                <Button
                  className="min-h-11"
                  disabled={busy || !rawOutput.trim()}
                  variant="outline"
                  onClick={() => void runParseOnly()}
                >
                  Parse raw output
                </Button>
              </div>
            </Disclosure>

            <Disclosure label="Prompts">
              <div className="space-y-stack-md">
                <PromptBlock body={KNOWLEDGE_CAPSULE_TITLE_SYSTEM} title="Capsule title" />
                <PromptBlock body={KNOWLEDGE_CAPSULE_SUMMARIZER_SYSTEM} title="Summarizer" />
                <PromptBlock body={CHAT_TITLE_SYSTEM} title="Legacy title" />
              </div>
            </Disclosure>
          </div>
        </PageContentFrame>
      </div>
    </Page>
  );
}

/** The capsule title, its word budget (grammar on hover) and, when asked for, the legacy title. */
function CapsuleResult({
  result,
  legacyTitle,
  error,
}: {
  result: KnowledgeCapsuleParseResult;
  legacyTitle: string | null;
  error?: string;
}) {
  return (
    <section aria-label="Result" aria-live="polite" className="space-y-stack-xs">
      <div className="flex items-baseline justify-between gap-inline-md">
        <p className="min-w-0 text-xl font-medium text-foreground">{result.title || "—"}</p>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={cn(
                "organic-focus shrink-0 cursor-default rounded-sm text-xs tabular-nums",
                result.status === "invalid" ? "text-destructive" : "text-muted-foreground"
              )}
              type="button"
            >
              {result.status === "ok" ? null : `${result.status} · `}
              {result.wordCount}/{KNOWLEDGE_CAPSULE_TITLE_MAX_WORDS}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            action · subject · additional, ≤{KNOWLEDGE_CAPSULE_SLOT_MAX_WORDS} words each
          </TooltipContent>
        </Tooltip>
      </div>
      {legacyTitle != null ? (
        <p className="text-sm text-muted-foreground">Legacy: {legacyTitle || "—"}</p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </section>
  );
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="organic-focus group flex min-h-11 w-full cursor-pointer items-center gap-inline-sm rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-stack-lg pt-stack-xs">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function PromptBlock({ title, body }: { title: string; body: string }) {
  return (
    <div className="space-y-stack-xs">
      <h2 className="text-xs text-muted-foreground">{title}</h2>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/30 p-inset-md font-mono text-2xs leading-relaxed text-muted-foreground">
        {body}
      </pre>
    </div>
  );
}
