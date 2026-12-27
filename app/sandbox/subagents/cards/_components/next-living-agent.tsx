"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";

import { useFlipboardNumber } from "@/components/molecules/flipboard/flipboard";
import { ChatThinking } from "@/components/chat/chat-loading";

import {
  demoActivity,
  demoLast as last,
  describeActivity,
  type Activity,
} from "./next-agent-activity";

import styles from "./next-living-agent.module.css";
import { NextCardIdentity, NextCardSurface } from "./next-subagent-card";
import { SubagentIdentityMark } from "@/components/agents/subagent-identity-mark";

import { cn } from "@/lib/utils";
import { CONNECTOR_STATUS_SETTLE_SECONDS } from "@/components/chat/connector-activity-motion";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/third-party/ui/dialog";

const EVENT_MS = 1100;
const POLL_MS = 4000;

function LiveActivity({ thread }: { thread: string }) {
  const [sample, setSample] = useState<{ activity: Activity; received: boolean }>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;

    async function poll() {
      try {
        const response = await fetch(
          `/sandbox/subagents/cards/live?thread=${encodeURIComponent(thread)}`,
          { signal: controller.signal, cache: "no-store" }
        );

        if (!response.ok) {
          setSample(undefined);
          setError(
            response.status === 409
              ? "Waiting for a matching assignment or reply"
              : `Child thread unavailable (${response.status})`
          );

          return;
        }
        const activity: Activity = await response.json();

        if (controller.signal.aborted) return;
        setError("");
        setSample((previous) => ({
          activity,
          received:
            previous?.activity.agentId === activity.agentId &&
            previous.activity.goalId === activity.goalId &&
            describeActivity(activity).count > describeActivity(previous.activity).count,
        }));
      } catch {
        if (!controller.signal.aborted) {
          setSample(undefined);
          setError("Live read unavailable");
        }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, POLL_MS);
      }
    }
    void poll();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [thread]);

  return sample ? (
    <AgentRow activity={sample.activity} receiving={sample.received} />
  ) : (
    <p role="status">{error || "Reading assignment…"}</p>
  );
}

export function NextLivingAgent() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [thread, setThread] = useState<string | null>(null);
  const demo = demoActivity(index);
  const received =
    index > 0 && describeActivity(demo).count > describeActivity(demoActivity(index - 1)).count;

  useEffect(() => {
    if (!playing || index === last) return;
    const timer = window.setTimeout(() => setIndex(index + 1), EVENT_MS);

    return () => window.clearTimeout(timer);
  }, [index, playing]);

  return (
    <section
      id="living-agent"
      aria-label="Next living agent"
      className="col-span-full mx-auto w-full max-w-sm space-y-stack-sm text-sm"
    >
      <div className="select-none flex items-center justify-between text-xs text-muted-foreground">
        <span>{thread === null ? "Next · deterministic demo" : "Next · live snapshot"}</span>
        <button
          type="button"
          className="py-inset-sm text-foreground"
          onClick={() => {
            setPlaying(false);
            setThread(thread === null ? "" : null);
          }}
        >
          {thread === null ? "Live" : "Demo"}
        </button>
        {thread === null && (
          <div className="flex items-center gap-inline-md">
            <span className="select-none tabular-nums">
              {index + 1}/{last + 1}
            </span>
            <button
              type="button"
              className="py-inset-sm text-foreground"
              onClick={() => {
                setIndex(0);
                setPlaying(true);
              }}
            >
              Replay
            </button>
            <button
              type="button"
              className="py-inset-sm text-foreground disabled:opacity-50"
              disabled={index === last}
              onClick={() => {
                setPlaying(false);
                setIndex(index + 1);
              }}
            >
              Step
            </button>
          </div>
        )}
      </div>
      {thread === null ? (
        <AgentRow activity={demo} receiving={received} />
      ) : (
        <>
          <form
            className="flex gap-inline-sm"
            onSubmit={(event) => {
              event.preventDefault();
              setThread(String(new FormData(event.currentTarget).get("thread")).trim());
            }}
          >
            <input
              className="min-w-0 flex-1 bg-transparent"
              name="thread"
              required
              aria-label="Child thread ID"
              placeholder="Child thread ID"
            />
            <button className="select-none" type="submit">
              Watch
            </button>
          </form>
          {thread && <LiveActivity key={thread} thread={thread} />}
        </>
      )}
    </section>
  );
}

function SourceCount({ count, beat }: { count: number; beat: number }) {
  const value = useFlipboardNumber(count, beat * 3 * 1000, "increment");
  return (
    <span
      aria-hidden
      className="inline-block text-right font-medium tabular-nums text-foreground"
      style={{ minWidth: `${Math.max(2, String(count).length)}ch` }}
    >
      <motion.span
        key={value}
        className="inline-block"
        initial={beat ? { y: "18%" } : false}
        animate={{ y: "0%" }}
        transition={{ duration: beat }}
      >
        {value}
      </motion.span>
    </span>
  );
}

function ActiveVerb({ verb }: { verb: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const previous = useRef(verb);
  const [generation, restart] = useState(0);

  useLayoutEffect(() => {
    // Before ChatThinking syncs its text, discard an unfinished sweep rather than
    // promoting a partly revealed word to a fully visible outgoing layer.
    if (previous.current !== verb && host.current?.querySelector(".processing-text-burn__char")) {
      restart((value) => value + 1);
    }
    previous.current = verb;
  }, [verb]);

  return (
    <span ref={host} className="block">
      <ChatThinking key={generation} as="span" text={verb} className="text-sm" />
    </span>
  );
}

function AgentRow({ activity, receiving }: { activity: Activity; receiving: boolean }) {
  const reduced = useReducedMotion();
  const [showAll, setShowAll] = useState(false);
  const { trace, searches, searchSources, verb, count, reaching, state } = describeActivity(
    activity,
    receiving
  );
  const beat = reduced ? 0 : CONNECTOR_STATUS_SETTLE_SECONDS;

  const transfer = receiving && !reduced;

  return (
    <Collapsible>
      <NextCardSurface className="flex w-full items-center gap-inline-md p-inset-sm text-left">
        <NextCardIdentity
          agent={activity}
          mark={
            <span className="relative flex shrink-0 items-center">
              <motion.span
                initial={false}
                animate={{
                  x: reaching && !reduced ? "12%" : "0%",
                  scaleX: transfer ? [1, 1.14, 1] : reaching && !reduced ? 1.12 : 1,
                  scaleY: transfer ? [1, 1.14, 1] : reaching && !reduced ? 0.92 : 1,
                }}
                transition={{ duration: beat * 3, delay: transfer ? beat * 2 : 0 }}
              >
                <SubagentIdentityMark
                  className="size-16"
                  seed={activity.goalId === "demo" ? "subagent-card-lab" : activity.agentId}
                  name={activity.name}
                  state={state}
                />
              </motion.span>
            </span>
          }
        >
          <span
            className={cn(
              "relative block w-fit whitespace-nowrap text-sm",
              activity.status === "done" ? "font-normal text-muted-foreground" : "font-medium"
            )}
            aria-live="polite"
          >
            {activity.status === "working" && !receiving && !reduced ? (
              <ActiveVerb verb={verb} />
            ) : (
              verb
            )}
            {(reaching || transfer) && !reduced && (
              <motion.span
                aria-hidden
                key={transfer ? "receive" : "reach"}
                className="absolute bottom-0 left-0 h-px w-full origin-left bg-gradient-to-r from-foreground/60 to-transparent"
                initial={{ x: transfer ? "0%" : "-45%", scaleX: transfer ? 1 : 0 }}
                animate={{ x: transfer ? "-90%" : "0%", scaleX: transfer ? 0 : 1 }}
                transition={{ duration: beat * 3 }}
              />
            )}
          </span>
        </NextCardIdentity>
        <CollapsibleTrigger
          type="button"
          aria-label={
            count
              ? `${count} ${count === 1 ? "source" : "sources"} · Activity trace for ${activity.name}`
              : `Trace for ${activity.name}`
          }
          className="organic-focus min-h-11 shrink-0 cursor-pointer px-inset-sm text-2xs text-muted-foreground underline decoration-dotted decoration-muted-foreground/50 underline-offset-4 hover:text-foreground hover:decoration-solid focus-visible:text-foreground focus-visible:decoration-solid focus-visible:decoration-2 data-[state=open]:text-foreground data-[state=open]:decoration-solid"
        >
          <span aria-live="polite" aria-atomic="true">
            {count > 0 ? (
              <>
                <span className="sr-only">{count} </span>
                <SourceCount count={count} beat={beat} /> {count === 1 ? "source" : "sources"}
              </>
            ) : (
              "Trace"
            )}
          </span>
        </CollapsibleTrigger>
      </NextCardSurface>
      <CollapsibleContent>
        <div
          role="region"
          aria-label={`${activity.name} activity trace`}
          tabIndex={0}
          className={cn(
            styles.trace,
            "organic-focus max-h-56 space-y-stack-md overflow-y-auto overscroll-contain p-inset-md text-xs text-foreground"
          )}
        >
          <p className="select-none font-medium">
            Organic <span className="text-muted-foreground">→</span> {activity.name}
          </p>
          {searches > 1 && (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}
              className="organic-focus flex w-full select-none items-center justify-between min-h-6 cursor-pointer font-medium"
            >
              <span>
                {searches} searches · {searchSources} {searchSources === 1 ? "source" : "sources"}
              </span>
              <span className="text-2xs text-muted-foreground underline decoration-dotted underline-offset-4 hover:decoration-solid">
                {showAll ? "Show summary" : "View timeline"}
              </span>
            </button>
          )}
          {trace.some(({ search }) => !search || searches < 2 || showAll) && (
            <ol
              aria-label="Tool calls"
              className="space-y-stack-md border-l border-border pl-inset-md"
            >
              {trace.map(({ key, call, search }) => {
                if (search && searches > 1 && !showAll) return null;

                return (
                  <li key={key} className="space-y-stack-xs">
                    <div className="flex select-none items-baseline gap-inline-sm text-2xs text-muted-foreground">
                      <span className="min-w-0 flex-1 break-words">
                        {call.tool === "research_search"
                          ? "Web search"
                          : call.tool.replaceAll("_", " ")}
                      </span>
                      {call.pending ? (
                        <span>Pending</span>
                      ) : call.failed ? (
                        <span className="text-destructive">Failed</span>
                      ) : call.sources.length > 0 ? (
                        <CallResult call={call} demo={activity.goalId === "demo"} />
                      ) : null}
                    </div>
                    {!call.pending && !call.failed && call.sources.length > 0 && (
                      <ul className="space-y-stack-xs">
                        {call.sources.map(({ title, url }, i) => (
                          <li key={`${i}-${url}`} className="break-words font-medium">
                            {activity.goalId !== "demo" && /^https?:\/\//i.test(url) ? (
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline-offset-4 hover:underline focus-visible:underline"
                              >
                                {title || url}
                              </a>
                            ) : (
                              title || url
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {activity.status === "done" && (
            <p className="flex select-none items-baseline justify-between font-normal">
              <span>
                {activity.name} <span className="text-muted-foreground">→</span> Organic
              </span>
              <span className="text-2xs text-muted-foreground">{verb}</span>
            </p>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function CallResult({ call, demo }: { call: Activity["calls"][number]; demo: boolean }) {
  const content = useRef<HTMLDivElement>(null);
  function handleOpenChange(open: boolean) {
    if (open || !content.current) return;
    // Select All can span the hidden trace. Clear that range before the portal unmounts.
    const selection = content.current.ownerDocument.getSelection();
    if (
      selection?.rangeCount &&
      !selection.isCollapsed &&
      selection.getRangeAt(0).intersectsNode(content.current)
    ) {
      selection.removeAllRanges();
    }
  }
  return (
    <Dialog onOpenChange={handleOpenChange}>
      <DialogTrigger
        aria-label={`Result for ${call.sources[0].title || call.sources[0].url}`}
        className="organic-focus select-none min-h-6 cursor-pointer text-foreground underline decoration-dotted underline-offset-4 hover:decoration-solid"
      >
        Result
      </DialogTrigger>
      <DialogContent
        ref={content}
        closeClassName="select-none"
        className="max-w-sm motion-reduce:animate-none"
      >
        <DialogTitle className="select-none">
          {call.tool === "research_search" ? "Web search" : call.tool.replaceAll("_", " ")} result
        </DialogTitle>
        <DialogDescription className="select-none">
          {demo ? "Demo data" : "Recorded sources"}
        </DialogDescription>
        <ul className="max-h-56 space-y-stack-md overflow-y-auto overscroll-contain text-sm">
          {call.sources.map(({ title, url }, i) => (
            <li key={`${i}-${url}`} className="break-words">
              {title && <p className="font-medium">{title}</p>}
              <p className="text-xs text-muted-foreground">{url}</p>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
