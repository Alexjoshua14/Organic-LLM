"use client";

import type { JevStageTraceEvent, JevStageTurnInsight } from "@/lib/jev-stage/schema";

import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Grip,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { Dialog, Popover, Tabs } from "radix-ui";

import { InsightContext } from "./insight-context";
import {
  INSIGHT_CLOSED_CLIP,
  INSIGHT_MINIMIZE_MS,
  INSIGHT_OPEN_CLIP,
  INSIGHT_RESTORE_MS,
} from "./insight-panel-motion";
import { useInsightPosition } from "./use-insight-position";

import {
  RippleText,
  RippleTextEntrance,
  useRippleTextQuiet,
} from "@/components/design-system/ripple-text";
import { DialogOverlay } from "@/components/third-party/ui/dialog";
import { copyTextToClipboard } from "@/lib/clipboard/copy";
import { JEV_GATEWAY_TRACE_MODEL } from "@/lib/jev-stage/constants";
import { glass } from "@/components/design-system/primitives";
import {
  initialInsightPager,
  insightPage,
  insightPagerReducer,
} from "@/lib/jev-stage/insight-pager";
import { summarizeCalls } from "@/lib/jev-stage/trace";
import {
  buildJevTraceView,
  formatJevInsightDebugLog,
  formatTraceMs,
  formatTraceUsd,
  insightOwnsDesign,
  jevTracePath,
  jevTraceTimeline,
  jevTraceTiming,
  traceForInsight,
  type JevTraceView,
} from "@/lib/jev-stage/trace-view";
import { cn } from "@/lib/utils";

function ConfidenceBars({ trace }: { trace: JevTraceView }) {
  const ranked = trace.decision?.distribution ?? [];
  const top = ranked.slice(0, 3);
  const rest = ranked.slice(3);

  return (
    <div className="space-y-1">
      {top.map((candidate) => (
        <div key={candidate.kind} className="flex items-center gap-2">
          <span className="w-24 truncate text-2xs text-muted-foreground">{candidate.kind}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted/60">
            <div
              className={cn(
                "h-full rounded-full bg-foreground/70",
                candidate.kind === trace.action?.action && "bg-primary"
              )}
              style={{ width: `${Math.round(candidate.p * 100)}%` }}
            />
          </div>
          <span className="w-8 text-right text-2xs tabular-nums text-muted-foreground">
            {candidate.p.toFixed(2)}
          </span>
        </div>
      ))}
      {rest.length > 0 && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              className="text-2xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              type="button"
            >
              +{rest.length} more
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="start"
              className={cn(
                glass({ opaque: true }),
                "z-240 w-64 rounded-xl p-3 text-2xs shadow-xl"
              )}
              sideOffset={6}
            >
              <ul className="space-y-1.5">
                {rest.map((candidate) => (
                  <li key={candidate.kind}>
                    <span className="font-medium">{candidate.kind}</span>{" "}
                    <span className="tabular-nums text-muted-foreground">
                      {candidate.p.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

function Glance({
  insight,
  timing,
  elapsed,
}: {
  insight: Pick<JevStageTurnInsight, "calls" | "totals">;
  timing: ReturnType<typeof jevTraceTiming>;
  elapsed: number;
}) {
  const rate = insight.calls.findLast((call) => call.tokensPerSecond != null)?.tokensPerSecond;
  const approximate = timing.estimated ? "≈" : "";

  return (
    <div
      className={cn(
        "grid gap-1 text-2xs tabular-nums text-muted-foreground",
        timing.stageBuildMs == null ? "grid-cols-3" : "grid-cols-4"
      )}
    >
      <div>
        <div className="text-foreground/80">{formatTraceUsd(insight.totals.costUsd)}</div>
        <div>total</div>
      </div>
      <div>
        <div className="text-foreground/80">
          {approximate}
          {formatTraceMs(timing.replyMs ?? elapsed)}
        </div>
        <div>{timing.replyMs == null ? "elapsed" : "turn ready"}</div>
      </div>
      {timing.stageBuildMs != null && (
        <div>
          <div className="text-foreground/80">
            {approximate}
            {formatTraceMs(timing.stageBuildMs)}
          </div>
          <div>Stage build</div>
        </div>
      )}
      <div>
        <div className="text-foreground/80">{insight.totals.cachedInputTokens}</div>
        <div>cached tok</div>
      </div>
      <div className="col-span-full flex flex-wrap gap-x-2 text-2xs leading-snug tabular-nums">
        <span>{insight.totals.inputTokens.toLocaleString()} in</span>
        <span>{insight.totals.outputTokens.toLocaleString()} out</span>
        {rate != null && <span>{rate} tok/s</span>}
      </div>
    </div>
  );
}

export function JevStageInsightPanel({
  insights,
  live,
  design,
  onEval,
  className,
}: {
  insights: JevStageTurnInsight[];
  live?: {
    /** The turn's request id; it becomes the finished insight's `turnId`. */
    id?: string;
    text: string;
    status: string;
    events: JevStageTraceEvent[];
    admission?: {
      submitToQueuedMs: number | null;
      submitToReservedMs: number | null;
      submitToAcceptedMs: number | null;
      serverQueuedMs: number | null;
      serverReservedMs: number | null;
      serverAcceptedMs: number | null;
    } | null;
  };
  design?: { turnId: string; status: string };
  onEval: (turnId: string, signal: "up" | "down", note?: string | null) => Promise<void>;
  className?: string;
}) {
  const { panel, offset, handle } = useInsightPosition();
  const [pager, page] = useReducer(insightPagerReducer, undefined, () => initialInsightPager());
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("pipeline");
  const [copied, setCopied] = useState(false);
  const count = insights.length + (live ? 1 : 0);
  const safeIndex = insightPage(pager, count);
  const insight = insights[safeIndex] ?? null;
  const note = insight ? (noteDrafts[insight.turnId] ?? "") : "";
  const livePage = !insight && live;
  // Lines ripple once per turn as they arrive; changing tab or page shows them still.
  const turnKey = insight?.turnId ?? live?.id ?? "live";
  const quiet = useRippleTextQuiet();
  const turnPage = (action: Parameters<typeof page>[0]) => {
    quiet();
    page(action);
  };
  const [minimized, setMinimized] = useState(false);
  const panelId = useId();
  const minimizeButton = useRef<HTMLButtonElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const focusAfterToggle = useRef(false);
  const reduceMotion = useReducedMotion();
  const minimize = (next: boolean) => {
    // Lines that arrived while Insight was minimized show still when it reopens.
    if (!next) quiet();
    focusAfterToggle.current = true;
    setMinimized(next);
  };

  useEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    // Focus follows to the control that undoes the toggle.
    (minimized ? restoreButton : minimizeButton).current?.focus({ preventScroll: true });
  }, [minimized]);
  const trace = useMemo(
    () => buildJevTraceView(insight ? traceForInsight(insight) : (live?.events ?? [])),
    [insight, live?.events]
  );
  const { rows } = jevTraceTimeline(trace);
  const calls = insight?.calls ?? [
    ...(trace.split?.model
      ? [
          {
            id: "split",
            operation: "jev-stage.split",
            model: trace.split.model,
            inputTokens: trace.split.inputTokens,
            outputTokens: trace.split.outputTokens,
            cachedInputTokens: 0,
            costUsd: trace.split.costUsd,
            latencyMs: trace.split.ms,
            timeToFirstTokenMs: null,
            tokensPerSecond: null,
          },
        ]
      : []),
    ...(trace.decision
      ? [
          {
            id: "jev",
            operation: "jev.route",
            model: JEV_GATEWAY_TRACE_MODEL,
            inputTokens: trace.decision.inputTokens,
            outputTokens: trace.decision.outputTokens,
            cachedInputTokens: 0,
            costUsd: trace.decision.costUsd,
            latencyMs: trace.decision.ms,
            timeToFirstTokenMs: null,
            tokensPerSecond: null,
          },
        ]
      : []),
    ...trace.hops.flatMap((hop) => (hop.call ? [hop.call] : [])),
  ];
  const usage = {
    ...summarizeCalls(calls),
    ...insight,
    calls,
  };
  const turnTiming = jevTraceTiming(trace);

  const follow = (
    <button
      aria-pressed={pager.follow}
      className={cn(
        "organic-focus rounded px-1 text-2xs",
        pager.follow ? "text-foreground" : "text-muted-foreground"
      )}
      type="button"
      onClick={() => turnPage({ type: "toggle", count })}
    >
      Follow latest
    </button>
  );

  const body =
    !insight && !livePage ? (
      <p className="text-2xs text-muted-foreground">Send a message to see Jev’s routing insight.</p>
    ) : (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <p className="line-clamp-2 shrink-0 text-2xs leading-snug text-muted-foreground">
          {insight?.userMessage ?? live?.text}
        </p>
        <Tabs.Root
          value={tab}
          onValueChange={(value) => {
            quiet();
            setTab(value);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Tabs.List
            aria-label="Turn details"
            className="flex shrink-0 gap-2 border-b border-border/50"
          >
            {["Pipeline", "Context"].map((label) => (
              <Tabs.Trigger
                key={label}
                value={label.toLowerCase()}
                className="organic-focus px-1 pb-1 text-2xs text-muted-foreground data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:underline data-[state=active]:underline-offset-4"
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content
            value="pipeline"
            className="organic-focus min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain py-2"
          >
            {design && insight && insightOwnsDesign(insight, design.turnId) && (
              <p role="status" className="text-2xs font-medium">
                <RippleText rippleKey={`${design.turnId}:design:${design.status}`} text={design.status} />
              </p>
            )}
            {livePage && (
              <p role="status" className="text-2xs text-muted-foreground">
                <RippleText rippleKey={`${turnKey}:status:${live.status}`} text={live.status} />
              </p>
            )}
            <ol aria-label="Route" className="flex flex-wrap gap-x-2 gap-y-1 text-2xs">
              {jevTracePath(trace).map((node, index) => (
                <li
                  key={node.id}
                  className="wrap-anywhere text-muted-foreground"
                  title={node.detail}
                >
                  {index > 0 && <span aria-hidden>→ </span>}
                  <span
                    className={cn(
                      node.status === "active" && "font-medium text-foreground",
                      node.status === "failed" && "text-destructive"
                    )}
                  >
                    {node.label}
                  </span>
                </li>
              ))}
            </ol>
            {trace.decision && (
              <div className="space-y-1">
                <p className="text-2xs text-muted-foreground">
                  {trace.decision.source === "jev" &&
                    trace.decision.floor > 0 &&
                    `Confidence floor ${trace.decision.floor.toFixed(2)}`}
                </p>
                <ConfidenceBars trace={trace} />
              </div>
            )}
            {!!insight?.requests?.length && (
              <ol aria-label="Requests" className="space-y-1 text-2xs">
                {insight.requests.map((request) => (
                  <li key={request.id}>
                    <p className="line-clamp-2 wrap-anywhere">{request.text}</p>
                    <p
                      className={cn(
                        "wrap-anywhere text-muted-foreground",
                        request.status !== "ok" && "text-destructive"
                      )}
                    >
                      {request.selected.kind} · {request.selected.confidence.toFixed(2)} ·{" "}
                      {request.status === "ok"
                        ? "done"
                        : request.status === "limit_error"
                          ? "hit a limit"
                          : "failed"}
                      {request.detail && ` · ${request.detail}`}
                    </p>
                  </li>
                ))}
              </ol>
            )}
            {insight?.correction && (
              <RippleText
                as="p"
                className="text-2xs font-medium"
                rippleKey={`${turnKey}:correction:${insight.correction.status}`}
                text={
                  insight.correction.status === "delivered"
                    ? "Correction delivered to the active worker"
                    : insight.correction.status === "unconfirmed"
                      ? "Correction delivery couldn’t be confirmed"
                      : "Correction wasn’t delivered to the active worker"
                }
              />
            )}
            {insight?.outcomeDetail && (
              <RippleText
                as="p"
                className="text-2xs text-destructive"
                rippleKey={`${turnKey}:outcome:${insight.outcomeDetail}`}
                text={insight.outcomeDetail}
              />
            )}
            {insight?.fallbackReason && (
              <p className="text-2xs text-muted-foreground">{insight.fallbackReason}</p>
            )}
            <ol aria-label="Timeline" className="space-y-2 border-t border-border/50 pt-2 text-2xs">
              {rows.map((row) => (
                // A row enters and its lines ripple as it arrives. After that only a changed
                // description ripples: the title keeps its key, and timings never ripple.
                <RippleTextEntrance
                  key={`${turnKey}:${row.id}`}
                  as="li"
                  className={cn(row.depth === 1 && "ml-2", row.depth === 2 && "ml-4")}
                  entranceKey={`${turnKey}:${row.id}`}
                >
                  <RippleText
                    as="p"
                    className={cn(
                      "text-2xs font-medium wrap-anywhere",
                      row.status === "failed" && "text-destructive"
                    )}
                    rippleKey={`${turnKey}:${row.id}:title`}
                    text={row.title}
                  />
                  {row.detail && (
                    <RippleText
                      as="p"
                      className="text-2xs wrap-anywhere text-muted-foreground"
                      rippleKey={`${turnKey}:${row.id}:detail:${row.detail}`}
                      text={row.detail}
                    />
                  )}
                  <p className="text-2xs tabular-nums text-muted-foreground">
                    {row.ms != null && formatTraceMs(row.ms)}
                    {row.ms != null && row.costUsd != null && " · "}
                    {row.costUsd != null && formatTraceUsd(row.costUsd)}
                  </p>
                </RippleTextEntrance>
              ))}
            </ol>
          </Tabs.Content>
          <Tabs.Content
            value="context"
            className="organic-focus min-h-0 flex-1 overflow-y-auto overscroll-contain py-2"
          >
            <InsightContext trace={trace} calls={calls} />
          </Tabs.Content>
        </Tabs.Root>
        <div className="shrink-0 border-t border-border/40 pt-2">
          <Glance insight={usage} timing={turnTiming} elapsed={trace.lastT} />
        </div>
        <div className="flex shrink-0 items-center gap-1 border-t border-border/40 pt-2">
          {(insight || livePage) && (
            <button
              aria-label={copied ? "Debug log copied" : "Copy turn debug log"}
              className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground"
              type="button"
              onClick={() => {
                const debugLog = formatJevInsightDebugLog({
                  insight,
                  live: livePage ? live : null,
                  trace,
                });

                void copyTextToClipboard(debugLog).then((ok) => {
                  if (!ok) return;
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1600);
                });
              }}
            >
              {copied ? (
                <Check aria-hidden className="size-3.5" />
              ) : (
                <Copy aria-hidden className="size-3.5" />
              )}
            </button>
          )}
          {insight && (
            <>
              {(["up", "down"] as const).map((signal) => {
                const Icon = signal === "up" ? ThumbsUp : ThumbsDown;

                return (
                  <button
                    key={signal}
                    aria-label={signal === "up" ? "Good turn" : "Bad turn"}
                    aria-pressed={insight.eval.signal === signal}
                    className={cn(
                      "rounded-lg p-1.5 text-muted-foreground hover:text-foreground",
                      insight.eval.signal === signal &&
                        (signal === "up" ? "text-primary" : "text-destructive")
                    )}
                    type="button"
                    onClick={() => void onEval(insight.turnId, signal, note || insight.eval.note)}
                  >
                    <Icon aria-hidden className="size-3.5" />
                  </button>
                );
              })}
              <Popover.Root>
                <Popover.Trigger asChild>
                  <button
                    aria-label="Add eval note"
                    className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground"
                    type="button"
                  >
                    <MessageSquare aria-hidden className="size-3.5" />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    className={cn(glass({ opaque: true }), "z-240 w-64 rounded-xl p-3 shadow-xl")}
                    sideOffset={6}
                  >
                    <textarea
                      className="mb-2 h-20 w-full resize-none rounded-md border border-border/60 bg-transparent p-2 text-2xs"
                      placeholder="Optional note"
                      value={note || insight.eval.note || ""}
                      onChange={(event) => {
                        const value = event.target.value;

                        setNoteDrafts((drafts) => ({ ...drafts, [insight.turnId]: value }));
                      }}
                    />
                    {/* A note belongs to a rating; it never records one on its own. */}
                    <button
                      className="text-2xs text-foreground underline-offset-2 hover:underline disabled:text-muted-foreground disabled:no-underline"
                      disabled={!insight.eval.signal}
                      type="button"
                      onClick={() => {
                        const signal = insight.eval.signal;

                        if (signal) void onEval(insight.turnId, signal, note || null);
                      }}
                    >
                      {insight.eval.signal ? "Save note" : "Rate the turn to save a note"}
                    </button>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </>
          )}
          <div className="ml-auto flex items-center gap-1">
            <button
              aria-label="Previous turn"
              className="rounded-lg p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
              disabled={safeIndex <= 0}
              type="button"
              onClick={() => turnPage({ type: "prev", count })}
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-2xs tabular-nums text-muted-foreground">
              {count ? safeIndex + 1 : 0}/{count}
            </span>
            <button
              aria-label="Next turn"
              className="rounded-lg p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
              disabled={safeIndex >= count - 1}
              type="button"
              onClick={() => turnPage({ type: "next", count })}
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
      </div>
    );

  const translate = `${offset.x}px ${offset.y}px`;
  const timing = (ms: number) => ({
    duration: reduceMotion ? 0 : ms / 1000,
    ease: "easeOut" as const,
  });

  return (
    <>
      {/* Desktop Insight minimizes into its top-right corner, where a tab reopens it. */}
      {minimized && (
        <motion.button
          ref={restoreButton}
          animate={{ opacity: 1 }}
          aria-controls={panelId}
          aria-expanded={false}
          aria-label="Show Insight"
          className={cn(
            glass({ opaque: true }),
            "organic-focus pointer-events-auto absolute right-0 top-0 z-10 hidden min-h-11 items-center gap-inline-xs rounded-2xl px-inset-sm text-2xs font-medium uppercase tracking-widest text-foreground md:flex"
          )}
          initial={{ opacity: 0 }}
          style={{ translate }}
          transition={timing(INSIGHT_MINIMIZE_MS)}
          type="button"
          onClick={() => minimize(false)}
        >
          <PanelRightOpen aria-hidden className="size-3.5" />
          Insight
        </motion.button>
      )}
      <motion.aside
        ref={panel}
        animate={
          minimized
            ? { clipPath: INSIGHT_CLOSED_CLIP, opacity: 0 }
            : { clipPath: INSIGHT_OPEN_CLIP, opacity: 1, transitionEnd: { clipPath: "none" } }
        }
        aria-hidden={minimized || undefined}
        aria-label="Jev insight"
        className={cn(
          glass({ opaque: true }),
          "absolute right-0 top-0 hidden w-64 max-w-full flex-col rounded-2xl p-3 shadow-lg md:flex",
          "h-96 max-h-full",
          minimized ? "pointer-events-none" : "pointer-events-auto",
          className
        )}
        id={panelId}
        inert={minimized}
        initial={false}
        style={{ translate }}
        transition={timing(minimized ? INSIGHT_MINIMIZE_MS : INSIGHT_RESTORE_MS)}
      >
        <header className="mb-2 flex items-center justify-between">
          <h2 className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            Insight
          </h2>
          <div className="flex items-center gap-1">
            {follow}
            <button
              {...handle}
              aria-label="Move Insight with arrow keys. Home resets its position."
              className="organic-focus touch-none cursor-grab rounded p-1 text-muted-foreground active:cursor-grabbing"
              type="button"
            >
              <Grip aria-hidden className="size-3.5" />
            </button>
            <button
              ref={minimizeButton}
              aria-controls={panelId}
              aria-expanded
              aria-label="Minimize Insight"
              className="organic-focus rounded p-1 text-muted-foreground"
              type="button"
              onClick={() => minimize(true)}
            >
              <PanelRightClose aria-hidden className="size-3.5" />
            </button>
          </div>
        </header>
        {body}
      </motion.aside>

      <Dialog.Portal>
        <DialogOverlay className="bg-background/70" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            glass({ opaque: true }),
            "fixed inset-x-3 bottom-0 z-230 flex h-96 max-h-dvh flex-col overflow-hidden rounded-t-2xl p-3 shadow-xl"
          )}
        >
          <div className="mb-2 flex shrink-0 items-center justify-between">
            <Dialog.Title className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
              Insight
            </Dialog.Title>
            {follow}
            <Dialog.Close
              aria-label="Close insight"
              className="organic-focus flex size-11 items-center justify-center rounded-md text-muted-foreground"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </div>
          <div className="scroll-area-safe-bottom flex min-h-0 flex-1 flex-col">{body}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </>
  );
}
