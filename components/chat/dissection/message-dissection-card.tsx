"use client";

import type { DissectionTitle } from "@/lib/dissection/title";
import type { MessageDissection } from "@/lib/dissection/model";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Minimize2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { ComposerActionButton } from "../composer-action-button";

import { glass } from "@/components/design-system/primitives";
import { formatPercent, formatTokens, formatUsd } from "@/lib/dissection/format";
import {
  DISSECTION_CONTENT_DELAY_S,
  DISSECTION_SECTION_ENTER_S,
  DISSECTION_SECTION_STAGGER_S,
  DISSECTION_TITLE_SWAP_S,
} from "@/lib/dissection/motion";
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
      className="space-y-stack-sm"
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

function UsageTile({
  label,
  tokens,
  usd,
  accent,
}: {
  label: string;
  tokens: number | null;
  usd: number | null;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg px-3 py-2 ring-1 ring-inset ring-border/40",
        accent && "dissection-cached-tile"
      )}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-medium tabular-nums text-foreground">{formatTokens(tokens)}</p>
      <p className="text-xs tabular-nums text-muted-foreground">{formatUsd(usd)}</p>
    </div>
  );
}

export type MessageDissectionCardProps = {
  dissection: MessageDissection;
  title: DissectionTitle;
  onClose: () => void;
};

/**
 * What went into one reply, in the space the thread used: the window it was sent with, the
 * model that answered, what it cost, and which messages, memories and tools were in play.
 */
export function MessageDissectionCard({ dissection, title, onClose }: MessageDissectionCardProps) {
  const reduceMotion = useReducedMotion();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const { cost, context, segments, tools, memories, model, usage } = dissection;
  const segmentTotal = segments.reduce((sum, s) => sum + s.tokens, 0);
  const delegates = tools.called.filter((call) => call.delegate);
  const otherCalls = tools.called.filter((call) => !call.delegate);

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

      <div className="min-h-0 flex-1 space-y-stack-2xl overflow-y-auto px-4 py-4">
        {!dissection.recorded ? (
          <p className="text-sm text-muted-foreground">
            This reply was saved before Organic recorded what went into each message, so only its
            title and model are known.
          </p>
        ) : null}

        {segments.length > 0 ? (
          <Section
            aside={
              dissection.windowTokens != null && dissection.contextWindowTokens
                ? `${formatTokens(dissection.windowTokens)} of ${formatTokens(dissection.contextWindowTokens)} tokens`
                : undefined
            }
            index={0}
            title="Context sent"
          >
            <div aria-hidden className="flex h-2 w-full overflow-hidden rounded-full bg-muted/60">
              {segments.map((segment) => (
                <span
                  key={segment.id}
                  className="h-full"
                  style={{ flexGrow: segment.tokens, backgroundColor: segment.color }}
                />
              ))}
            </div>
            <ul className="grid grid-cols-2 gap-x-inline-lg gap-y-stack-xs text-xs sm:grid-cols-3">
              {segments.map((segment) => (
                <li key={segment.id} className="flex items-center gap-inline-sm">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: segment.color }}
                  />
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {segment.label}
                  </span>
                  <span className="tabular-nums text-foreground/90">
                    {formatTokens(segment.tokens)}
                  </span>
                  <span className="sr-only">
                    {formatPercent(segmentTotal ? segment.tokens / segmentTotal : null)}
                  </span>
                </li>
              ))}
            </ul>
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
            <div className="grid grid-cols-3 gap-inline-sm">
              <UsageTile
                label="Fresh input"
                tokens={cost.uncachedInput.tokens}
                usd={cost.uncachedInput.usd}
              />
              <UsageTile
                accent
                label="Cached input"
                tokens={cost.cachedInput.tokens}
                usd={cost.cachedInput.usd}
              />
              <UsageTile label="Output" tokens={cost.output.tokens} usd={cost.output.usd} />
            </div>
            {dissection.cacheHitRatio != null ? (
              <div className="space-y-stack-xs">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Cache hit</span>
                  <span className="tabular-nums">{formatPercent(dissection.cacheHitRatio)}</span>
                </div>
                <div aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-muted/60">
                  <span
                    className="dissection-cache-meter block h-full rounded-full"
                    style={{ width: `${Math.round(dissection.cacheHitRatio * 100)}%` }}
                  />
                </div>
              </div>
            ) : null}
            {!usage.complete ? (
              <p className="text-xs text-muted-foreground">
                The reply stopped early; these totals cover what ran.
              </p>
            ) : null}
          </Section>
        ) : null}

        <Section
          aside={
            context.packedMessageCount != null && context.totalThreadMessages != null
              ? `${context.packedMessageCount} of ${context.totalThreadMessages} in the thread`
              : undefined
          }
          index={2}
          title="Messages in context"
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
          {context.messages.length === 0 ? (
            <p className="text-sm text-muted-foreground">No earlier messages went in.</p>
          ) : (
            <ol className="space-y-stack-xs">
              {context.messages.map((m) => (
                <li
                  key={m.id}
                  className={cn(
                    "flex items-baseline gap-inline-sm rounded-md px-2 py-1 text-sm",
                    m.isPrompt && "ring-1 ring-inset ring-border/50"
                  )}
                >
                  <span className="w-12 shrink-0 text-xs uppercase tracking-wide text-muted-foreground">
                    {m.role === "user" ? "You" : m.role === "assistant" ? "Organic" : "System"}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-foreground/90">{m.excerpt}</span>
                  {m.isPrompt ? (
                    <span className="shrink-0 text-xs text-muted-foreground">prompt</span>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </Section>

        <Section index={3} title="Memories and tools">
          <dl className="grid grid-cols-2 gap-inline-md text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">Memories injected</dt>
              <dd className="tabular-nums text-foreground">{memories.injected}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Memories referenced</dt>
              <dd className="tabular-nums text-foreground">{memories.referenced}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Tools armed</dt>
              <dd className="tabular-nums text-foreground">{tools.armed.length}</dd>
            </div>
          </dl>
          {delegates.length > 0 ? (
            <div className="space-y-stack-xs">
              <p className="text-xs text-muted-foreground">Other models called</p>
              <ul className="space-y-stack-xs">
                {delegates.map((call) => (
                  <li key={call.id} className="flex items-baseline gap-inline-sm text-sm">
                    <span className="text-foreground">{call.delegate!.modelName}</span>
                    {call.delegate!.lane ? (
                      <span className="text-xs text-muted-foreground">
                        {call.delegate!.lane} lane
                      </span>
                    ) : null}
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                      {formatTokens(call.delegate!.inputTokens)} in ·{" "}
                      {formatTokens(call.delegate!.outputTokens)} out
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {otherCalls.length > 0 ? (
            <div className="space-y-stack-xs">
              <p className="text-xs text-muted-foreground">Tools called</p>
              <ul className="flex flex-wrap gap-inline-sm">
                {otherCalls.map((call) => (
                  <li
                    key={call.id}
                    className="rounded-md px-2 py-0.5 text-xs text-foreground/90 ring-1 ring-inset ring-border/50"
                    title={call.state}
                  >
                    {toolLabel(call.name)}
                    {call.state === "output-error" ? " · failed" : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {tools.armed.length > 0 ? (
            <details className="text-xs text-muted-foreground">
              <summary className="organic-focus cursor-pointer select-none">
                Armed for this turn
              </summary>
              <p className="pt-1 leading-relaxed">{tools.armed.map(toolLabel).join(" · ")}</p>
            </details>
          ) : null}
        </Section>
      </div>
    </article>
  );
}
