"use client";
import { useEffect, useState } from "react";
import { AgentRow } from "@/components/agents/agent-row";
import {
  demoActivity,
  demoLast as last,
  describeActivity,
  type Activity,
} from "./next-agent-activity";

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
        <AgentRow demo activity={demo} receiving={received} />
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
