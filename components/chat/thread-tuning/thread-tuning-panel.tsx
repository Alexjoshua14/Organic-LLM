"use client";

import type { StoredThreadTuning } from "@/lib/thread-tuning/client-store";
import type { ThreadTuningKind } from "@/lib/thread-tuning/types";

import "./thread-tuning.css";

import { motion, useReducedMotion } from "framer-motion";
import { XIcon } from "lucide-react";
import { useEffect } from "react";

import { ComposerActionButton } from "../composer-action-button";

import ShinyText from "@/components/ShinyText";
import { glass } from "@/components/design-system/primitives";
import { modelProfileById } from "@/lib/thread-tuning/model-profiles";
import {
  THREAD_TUNING_PANEL_ENTER_S,
  THREAD_TUNING_PANEL_EXIT_S,
  THREAD_TUNING_STARTER_STAGGER_S,
} from "@/lib/thread-tuning/motion";
import { cn } from "@/lib/utils";

const MODES: { kind: ThreadTuningKind; label: string }[] = [
  { kind: "intent", label: "Intent" },
  { kind: "persona", label: "Persona" },
];

const DESCRIPTION: Record<ThreadTuningKind, string> = {
  intent: "What you're working on · Auto pins a model for this thread",
  persona: "How this thread answers · each instruction refines one persona",
};

const EMPTY: Record<ThreadTuningKind, string> = {
  intent:
    "Tell Organic what you're working on. Auto pins the model best suited to it, and every message in this thread continues that line of thought.",
  persona:
    "Say how this thread's model should respond. Each instruction is merged into one persona that stays with this thread.",
};

const SUBMITTING: Record<ThreadTuningKind, string> = {
  intent: "Reading your intent",
  persona: "Refining the persona",
};

export type ThreadTuningPanelProps = {
  mode: ThreadTuningKind;
  onModeChange: (mode: ThreadTuningKind) => void;
  tuning: StoredThreadTuning | null;
  starters: string[] | null;
  submitting: boolean;
  error: string | null;
  onStarter: (text: string) => void;
  onClear: (kind: ThreadTuningKind) => void;
  onClose: () => void;
  className?: string;
};

function TuningChip({
  children,
  onClick,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      className={cn(
        "organic-focus rounded-md px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-inset ring-border/50",
        "motion-safe:transition-[color,box-shadow] motion-safe:duration-200 hover:text-foreground hover:ring-border"
      )}
      title={title}
      type="button"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * Thread tuning, floating above CoreInput like `/btw`. While it is open CoreInput sends here:
 * the text is reviewed, then pins this thread's intent or refines its persona. Closing returns
 * the composer to the thread.
 */
export function ThreadTuningPanel({
  mode,
  onModeChange,
  tuning,
  starters,
  submitting,
  error,
  onStarter,
  onClear,
  onClose,
  className,
}: ThreadTuningPanelProps) {
  const reduceMotion = useReducedMotion();
  const intent = tuning?.intent?.view;
  const persona = tuning?.persona?.view;
  const profile = intent ? modelProfileById(intent.modelId) : undefined;
  const hasState = mode === "intent" ? Boolean(intent) : Boolean(persona);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      onClose();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <motion.section
      animate={{
        opacity: 1,
        y: 0,
        transition: { duration: THREAD_TUNING_PANEL_ENTER_S, ease: "easeOut" },
      }}
      aria-label="Thread tuning"
      className={cn(
        glass(),
        "w-full overflow-hidden rounded-xl shadow-lg shadow-black/10",
        className
      )}
      data-thread-tuning-panel={mode}
      exit={{
        opacity: 0,
        y: reduceMotion ? 0 : 4,
        transition: { duration: THREAD_TUNING_PANEL_EXIT_S, ease: "easeIn" },
      }}
      initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
    >
      <header className="flex items-center gap-2 border-b border-border/40 px-3 py-1.5">
        <div aria-label="Tune" className="flex items-center gap-1" role="tablist">
          {MODES.map(({ kind, label }) => (
            <button
              key={kind}
              aria-selected={mode === kind}
              className={cn(
                "organic-focus rounded px-1.5 py-0.5 font-mono text-xs uppercase tracking-wide",
                "motion-safe:transition-colors motion-safe:duration-200",
                mode === kind
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              role="tab"
              type="button"
              onClick={() => onModeChange(kind)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{DESCRIPTION[mode]}</p>
        <ComposerActionButton
          aria-label="Close thread tuning"
          className="size-7 min-w-7 p-0"
          title="Close (Esc)"
          onClick={onClose}
        >
          <XIcon className="size-4" />
        </ComposerActionButton>
      </header>

      <span aria-live="polite" className="sr-only" role="status">
        {submitting ? SUBMITTING[mode] : ""}
      </span>

      <div className="max-h-96 space-y-stack-md overflow-y-auto px-3 py-3 text-sm">
        {mode === "intent" && intent ? (
          <div className="space-y-stack-sm" data-thread-tuning-state="intent">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-medium text-foreground">{intent.label}</p>
              <button
                className="organic-focus shrink-0 text-xs text-muted-foreground hover:text-foreground"
                type="button"
                onClick={() => onClear("intent")}
              >
                Clear
              </button>
            </div>
            {intent.summary ? (
              <p className="text-xs text-muted-foreground">{intent.summary}</p>
            ) : null}
            <p className="flex items-center gap-1.5 text-xs text-foreground/90">
              <span aria-hidden className="tt-lumen-dot size-1.5 rounded-full" />
              Auto pinned <span className="font-medium">{intent.modelName}</span>
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">{intent.why}</p>
            {profile ? (
              <dl className="grid gap-stack-sm text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-foreground/80">Strong at</dt>
                  <dd className="text-muted-foreground">
                    {profile.strengths.slice(0, 2).join(" · ")}
                  </dd>
                </div>
                <div>
                  <dt className="text-foreground/80">Hands off</dt>
                  <dd className="text-muted-foreground">{profile.weaknesses[0]}</dd>
                </div>
              </dl>
            ) : null}
          </div>
        ) : null}

        {mode === "persona" && persona ? (
          <div className="space-y-stack-sm" data-thread-tuning-state="persona">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs text-muted-foreground">{persona.lastChange}</p>
              <button
                className="organic-focus shrink-0 text-xs text-muted-foreground hover:text-foreground"
                type="button"
                onClick={() => onClear("persona")}
              >
                Clear
              </button>
            </div>
            <p className="whitespace-pre-line text-sm text-foreground">{persona.text}</p>
          </div>
        ) : null}

        {!hasState && !submitting ? <p className="text-muted-foreground">{EMPTY[mode]}</p> : null}

        {submitting ? <ShinyText className="text-sm" text={SUBMITTING[mode]} /> : null}

        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        <div className="space-y-stack-sm">
          <p className="text-xs text-muted-foreground">
            {hasState ? "Refine it, or try:" : "Type it below, or start from:"}
          </p>
          {starters === null ? (
            <ShinyText className="text-xs" text="Tailoring starters" />
          ) : (
            <ul className="flex flex-wrap gap-2">
              {starters.map((starter, index) => (
                <motion.li
                  key={starter}
                  animate={{ opacity: 1, y: 0 }}
                  initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
                  transition={{
                    delay: reduceMotion ? 0 : index * THREAD_TUNING_STARTER_STAGGER_S,
                    duration: THREAD_TUNING_PANEL_ENTER_S,
                    ease: "easeOut",
                  }}
                >
                  <TuningChip title="Put this in the composer" onClick={() => onStarter(starter)}>
                    {starter}
                  </TuningChip>
                </motion.li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </motion.section>
  );
}
