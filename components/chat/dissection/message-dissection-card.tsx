"use client";

import type { DissectionTitle } from "@/lib/dissection/title";
import type { MessageDissection } from "@/lib/dissection/model";
import type { ToolOutputBreakdown, ToolOutputRow } from "@/lib/dissection/tool-breakdown";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Minimize2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { ComposerActionButton } from "../composer-action-button";

import { AssembledCallDiagnostics } from "@/components/chat/assembled-call-summary";
import {
  ContextCompositionBar,
  ContextDonut,
  ContextPill,
} from "@/components/chat/context-budget-indicator";
import { glass } from "@/components/design-system/primitives";
import { getContextComposition } from "@/lib/chat/context-budget";
import { summarizeContextMemories } from "@/lib/chat/context-memory";
import { getActiveToolCategories } from "@/lib/chat/tool-categories";
import { formatPercent, formatTokens, formatUsd } from "@/lib/dissection/format";
import {
  DISSECTION_CONTENT_DELAY_S,
  DISSECTION_SECTION_ENTER_S,
  DISSECTION_SECTION_STAGGER_S,
  DISSECTION_TITLE_SWAP_S,
} from "@/lib/dissection/motion";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { cn } from "@/lib/utils";

const TOOL_LABELS: Record<string, string> = {
  delegate_to_model: "Delegate",
  dispatch_subagent: "Subagent",
  web_search: "Web search",
  search_memories: "Memory search",
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function Section({
  index,
  title,
  aside,
  children,
}: {
  index: number;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.section
      animate={{ opacity: 1, y: 0 }}
      aria-label={title}
      className="space-y-stack-md py-stack-xl first:pt-0 last:pb-0"
      initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }}
      transition={{
        delay: reduceMotion ? 0 : DISSECTION_CONTENT_DELAY_S + index * DISSECTION_SECTION_STAGGER_S,
        duration: DISSECTION_SECTION_ENTER_S,
        ease: "easeOut",
      }}
    >
      <div className="flex items-baseline justify-between gap-inline-sm">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
        {aside ? <div className="text-xs text-muted-foreground">{aside}</div> : null}
      </div>
      {children}
    </motion.section>
  );
}

/**
 * The card's second level: one summary line, closed when the card opens, details on demand.
 * Every drill-down (messages in the window, per-tool output) uses this, so they behave alike.
 */
function Disclosure({
  summary,
  meta,
  children,
}: {
  summary: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="group/disclosure">
      <summary className="organic-focus flex cursor-pointer select-none items-baseline justify-between gap-inline-sm text-sm text-foreground/90">
        <span className="min-w-0 truncate">{summary}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {meta ? <>{meta} · </> : null}
          <span className="group-open/disclosure:hidden">Show</span>
          <span className="hidden group-open/disclosure:inline">Hide</span>
        </span>
      </summary>
      <div className="space-y-stack-sm pt-stack-sm">{children}</div>
    </details>
  );
}

function ToolOutputRowItem({ row, total }: { row: ToolOutputRow; total: number }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-inline-sm gap-y-stack-xs text-sm">
      <ul className="flex">
        <ContextPill>{row.kind === "tool" ? toolLabel(row.name) : row.name}</ContextPill>
      </ul>
      <span className="text-xs text-muted-foreground">
        {row.calls} {row.kind === "tool" ? (row.calls === 1 ? "call" : "calls") : "parts"}
        {row.calls > 1 ? ` · largest ${formatTokens(row.largestCallTokens)}` : ""}
      </span>
      <span className="ml-auto tabular-nums text-foreground">≈{formatTokens(row.tokens)}</span>
      <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
        {formatPercent(total > 0 ? row.tokens / total : null)}
      </span>
    </li>
  );
}

/**
 * What "Tool outputs" is made of: per tool, its calls, tokens and share, biggest first. Second
 * level: closed when the card opens.
 */
function ToolOutputList({ breakdown }: { breakdown: ToolOutputBreakdown }) {
  const { rows, totalTokens } = breakdown;
  const top = rows[0];

  return (
    <Disclosure
      meta={`${rows.length} source${rows.length === 1 ? "" : "s"}`}
      summary={
        top
          ? `Tool outputs ≈${formatTokens(totalTokens)} · most from ${top.kind === "tool" ? toolLabel(top.name) : top.name}`
          : "Tool outputs"
      }
    >
      <ul aria-label="Tool outputs by tool" className="space-y-stack-xs">
        {rows.map((row) => (
          <ToolOutputRowItem key={row.key} row={row} total={totalTokens} />
        ))}
      </ul>
    </Disclosure>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums text-foreground">
        {value.toLocaleString("en-US")}
      </dd>
    </div>
  );
}

function TextStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium text-foreground" title={value}>
        {value}
      </dd>
    </div>
  );
}

/** A labelled block inside a section: label and content sit close; blocks sit apart. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-stack-xs">
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function UsageCell({
  label,
  tokens,
  usd,
  note,
}: {
  label: string;
  tokens: number | null;
  usd: number | null;
  note?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-inline-sm tabular-nums">
        <span className="text-sm font-medium text-foreground">{formatTokens(tokens)}</span>
        <span className="text-xs text-muted-foreground">{formatUsd(usd)}</span>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </dd>
    </div>
  );
}

export type MessageDissectionCardProps = {
  dissection: MessageDissection;
  title: DissectionTitle;
  onClose: () => void;
  /** Admin-only diagnostics. Never an authorization check. */
  isAdmin?: boolean;
};

/**
 * What went into one reply, in the space the thread used: the window it was sent with, the
 * model that answered, what it cost, and which messages, memories and tools were in play.
 */
export function MessageDissectionCard({
  dissection,
  title,
  onClose,
  isAdmin = false,
}: MessageDissectionCardProps) {
  const reduceMotion = useReducedMotion();
  const runtimeAdmin = useIsAdmin();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const { cost, context, tools, memories, model, usage, toolOutputs, runtime } = dissection;
  const composition = dissection.budget ? getContextComposition(dissection.budget) : null;
  const memoryRefs = dissection.budget?.memoryContext
    ? summarizeContextMemories(dissection.budget.memoryContext)
    : null;
  const armedCategories = getActiveToolCategories(tools.armed);
  const delegates = tools.called.filter((call) => call.delegate);
  const otherCalls = tools.called.filter((call) => !call.delegate);
  const showRuntime = runtimeAdmin === true && runtime != null;

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <article
      aria-label="Message dissection"
      className={cn(
        glass(),
        "flex h-full w-full flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/20"
      )}
      data-message-dissection={dissection.messageId}
    >
      <header className="flex items-start gap-inline-md border-b border-border/40 px-4 py-3">
        <div className="min-w-0 flex-1 space-y-stack-xs">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Dissection</p>
          <AnimatePresence initial={false} mode="wait">
            <motion.h2
              key={title.title}
              animate={{ opacity: 1 }}
              className="truncate text-base font-medium text-foreground sm:text-lg"
              exit={{ opacity: 0 }}
              initial={{ opacity: reduceMotion ? 1 : 0 }}
              title={title.title}
              transition={{ duration: reduceMotion ? 0 : DISSECTION_TITLE_SWAP_S }}
            >
              {title.title}
            </motion.h2>
          </AnimatePresence>
          <p className="flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-inline-xs text-foreground/90">
              <span aria-hidden className="dissection-lumen-dot size-1.5 rounded-full" />
              {model.name ?? "Model not recorded"}
            </span>
            {model.viaAuto ? <span>via Auto</span> : null}
            {cost.totalUsd != null ? (
              <span className="tabular-nums">{formatUsd(cost.totalUsd)}</span>
            ) : null}
            {usage?.modelCalls ? (
              <span>
                {usage.modelCalls} model call{usage.modelCalls === 1 ? "" : "s"}
              </span>
            ) : null}
          </p>
        </div>
        <ComposerActionButton
          ref={closeRef}
          aria-label="Close dissection (Esc)"
          className="organic-focus size-8 min-w-8 p-0"
          title="Back to the thread (Esc)"
          onClick={onClose}
        >
          <Minimize2 className="size-4" />
        </ComposerActionButton>
      </header>

      {/* Sections are divided and spaced apart; everything inside one sits close together. */}
      <div className="min-h-0 flex-1 divide-y divide-border/40 overflow-y-auto px-4 py-stack-xl">
        {!dissection.recorded ? (
          <p className="text-sm text-muted-foreground">
            This reply was saved before Organic recorded what went into each message, so only its
            title and model are known.
          </p>
        ) : null}

        {dissection.budget ? (
          <Section index={0} title="Context sent">
            <div className="flex items-center gap-inline-lg">
              <ContextDonut budget={dissection.budget} size="lg" />
              <div className="min-w-0 flex-1 space-y-stack-xs">
                <p className="font-mono text-xs text-muted-foreground">
                  {formatTokens(dissection.budget.nextSubmitTokens)} /{" "}
                  {formatTokens(dissection.budget.inputBudgetTokens)} input tokens
                </p>
                {composition ? (
                  <p className="text-xs text-muted-foreground">
                    {composition.conversationPercent}% conversation ·{" "}
                    {composition.scaffoldingPercent}% scaffolding
                  </p>
                ) : null}
                <ContextCompositionBar budget={dissection.budget} />
              </div>
            </div>
            {toolOutputs.rows.length > 0 ? <ToolOutputList breakdown={toolOutputs} /> : null}
          </Section>
        ) : null}

        {usage ? (
          <Section
            aside={
              cost.totalSource === "gateway"
                ? "Total billed by the Gateway · split at list prices"
                : cost.totalSource === "estimate"
                  ? "Estimated at list prices"
                  : undefined
            }
            index={1}
            title="Tokens and cost"
          >
            <dl className="grid grid-cols-2 gap-x-inline-lg gap-y-stack-sm sm:grid-cols-4">
              <UsageCell
                label="Fresh input"
                tokens={cost.uncachedInput.tokens}
                usd={cost.uncachedInput.usd}
              />
              <UsageCell
                label="Cached input"
                note={
                  dissection.cacheHitRatio != null
                    ? `${formatPercent(dissection.cacheHitRatio)} hit`
                    : undefined
                }
                tokens={cost.cachedInput.tokens}
                usd={cost.cachedInput.usd}
              />
              <UsageCell label="Output" tokens={cost.output.tokens} usd={cost.output.usd} />
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Total</dt>
                <dd className="text-sm font-medium tabular-nums text-foreground">
                  {cost.totalSource === "estimate" ? "~" : ""}
                  {formatUsd(cost.totalUsd)}
                </dd>
              </div>
            </dl>
            {!usage.complete ? (
              <p className="text-xs text-muted-foreground">
                The reply stopped early; these totals cover what ran.
              </p>
            ) : null}
          </Section>
        ) : null}

        <Section index={2} title="Messages in context">
          <Disclosure
            meta={
              context.packedMessageCount != null && context.totalThreadMessages != null
                ? `${context.packedMessageCount} of ${context.totalThreadMessages} in the thread`
                : undefined
            }
            summary={
              context.messages.length === 0
                ? "No earlier messages went in"
                : `${context.messages.length} message${context.messages.length === 1 ? "" : "s"} went in`
            }
          >
            {context.includesRollingSummary || context.unavailable > 0 || !context.exact ? (
              <p className="text-xs text-muted-foreground">
                {[
                  context.includesRollingSummary
                    ? "Older messages went in as a rolling summary."
                    : null,
                  context.unavailable > 0
                    ? `${context.unavailable} older message${context.unavailable === 1 ? " isn't" : "s aren't"} loaded here.`
                    : null,
                  !context.exact ? "Reconstructed from position: ids weren't recorded." : null,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </p>
            ) : null}
            <ol className="space-y-stack-xs">
              {context.messages.map((m) => (
                <li
                  key={m.id}
                  className={cn(
                    "flex items-baseline gap-inline-md rounded-md px-2 py-1 text-sm",
                    m.isPrompt && "ring-1 ring-inset ring-border/50"
                  )}
                >
                  <span className="min-w-16 shrink-0 text-xs uppercase tracking-wide text-muted-foreground">
                    {m.role === "user" ? "You" : m.role === "assistant" ? "Organic" : "System"}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-foreground/90">{m.excerpt}</span>
                  {m.isPrompt ? (
                    <span className="shrink-0 text-xs text-muted-foreground">prompt</span>
                  ) : null}
                </li>
              ))}
            </ol>
          </Disclosure>
        </Section>

        <Section index={3} title="Memories and tools">
          <div className="space-y-stack-lg">
            <dl className="grid grid-cols-2 gap-x-inline-lg gap-y-stack-sm sm:grid-cols-4">
              <Stat label="Memories in context" value={memoryRefs?.total ?? memories.injected} />
              {memoryRefs ? (
                <>
                  <Stat label="Automatic retrieval" value={memoryRefs.automatic} />
                  <Stat label="Fetched by tools" value={memoryRefs.tools} />
                </>
              ) : null}
              <Stat label="Tools armed" value={tools.armed.length} />
            </dl>

            {armedCategories.length > 0 ? (
              <Group label="Armed for this turn">
                <ul aria-label="Armed tool categories" className="flex flex-wrap gap-1">
                  {armedCategories.map((category) => (
                    <ContextPill key={category}>{category}</ContextPill>
                  ))}
                </ul>
                <details className="group/armed">
                  <summary className="organic-focus cursor-pointer select-none text-xs text-muted-foreground">
                    <span className="group-open/armed:hidden">Show all {tools.armed.length}</span>
                    <span className="hidden group-open/armed:inline">Hide tools</span>
                  </summary>
                  <ul aria-label="Armed tools" className="flex flex-wrap gap-1 pt-stack-sm">
                    {tools.armed.map((name) => (
                      <ContextPill key={name}>{toolLabel(name)}</ContextPill>
                    ))}
                  </ul>
                </details>
              </Group>
            ) : null}

            {otherCalls.length > 0 ? (
              <Group label="Tools called">
                <ul aria-label="Tools called" className="flex flex-wrap gap-1">
                  {otherCalls.map((call) => (
                    <ContextPill
                      key={call.id}
                      className={cn(call.state === "output-error" && "text-destructive")}
                      title={call.state}
                    >
                      {toolLabel(call.name)}
                      {call.state === "output-error" ? " · failed" : ""}
                    </ContextPill>
                  ))}
                </ul>
              </Group>
            ) : null}

            {delegates.length > 0 ? (
              <Group label="Other models called">
                <ul className="space-y-stack-xs">
                  {delegates.map((call) => (
                    <li key={call.id} className="flex items-baseline gap-inline-sm text-sm">
                      <span className="text-foreground">{call.delegate!.modelName}</span>
                      {call.delegate!.lane ? (
                        <ul className="flex">
                          <ContextPill>{call.delegate!.lane} lane</ContextPill>
                        </ul>
                      ) : null}
                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                        {formatTokens(call.delegate!.inputTokens)} in ·{" "}
                        {formatTokens(call.delegate!.outputTokens)} out
                      </span>
                    </li>
                  ))}
                </ul>
              </Group>
            ) : null}
          </div>
        </Section>

        {showRuntime && runtime ? (
          <Section index={4} title="Runtime">
            <dl className="grid grid-cols-2 gap-x-inline-lg gap-y-stack-sm sm:grid-cols-3">
              <TextStat label="Instance" value={runtime.deployment} />
              <TextStat label="Commit" value={runtime.sha} />
              <TextStat label="Version" value={runtime.version} />
              <TextStat label="Model route" value={runtime.modelRoute} />
              <TextStat label="Memory" value={runtime.memory} />
              <TextStat label="Time (UTC hour)" value={runtime.timeHourUtc} />
              {runtime.client?.viewport ? (
                <TextStat label="Viewport" value={runtime.client.viewport} />
              ) : null}
              {runtime.client?.input ? (
                <TextStat label="Input" value={runtime.client.input} />
              ) : null}
            </dl>
          </Section>
        ) : null}
        {isAdmin && dissection.dispatchCalls.length > 0 ? (
          <Section index={5} title="Subagent calls">
            <Disclosure
              meta={`${dissection.dispatchCalls.length}`}
              summary="Assembled worker calls · counts and refs only"
            >
              <ul aria-label="Assembled worker calls" className="space-y-stack-md">
                {dissection.dispatchCalls.map((row) => (
                  <li key={row.id}>
                    <AssembledCallDiagnostics
                      call={row.call}
                      dryRun={row.dryRun}
                      specialist={row.specialist ?? undefined}
                    />
                  </li>
                ))}
              </ul>
            </Disclosure>
          </Section>
        ) : null}
      </div>
    </article>
  );
}
