"use client";

import type { RecipeCardBody } from "@/lib/schemas/gen-ui/recipe-card";
import type { WorkSession, WorkTimer } from "@/lib/strata/work/document";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Pause, Play, Timer, X } from "lucide-react";

import { Action, actions, disclosure, Field, heading, muted, Note, panel } from "./controls";

import { recipeIngredientToText } from "@/lib/schemas/gen-ui/recipe-card";
import { MAX_TIMER_SECONDS, suggestedSeconds, timerLabel } from "@/lib/strata/work/artifacts";
import { remainingMs, toggleTimer } from "@/lib/strata/work/document";

const TICK_MS = 1000;

function NewTimer({
  text,
  step,
  onStart,
}: {
  text: string;
  step: number;
  onStart: (timer: WorkTimer) => void;
}) {
  const suggested = suggestedSeconds(text);
  const [minutes, setMinutes] = useState(suggested ? String(Math.floor(suggested / 60)) : "");
  const [seconds, setSeconds] = useState(suggested ? String(suggested % 60) : "");
  const total = Number(minutes) * 60 + Number(seconds);
  const valid =
    /^\d*$/.test(minutes) &&
    /^\d*$/.test(seconds) &&
    Number(seconds) < 60 &&
    total > 0 &&
    total <= MAX_TIMER_SECONDS;

  return (
    <form
      className="flex flex-wrap items-end gap-inline-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid)
          onStart({ step, durationMs: total * 1000, clock: { until: Date.now() + total * 1000 } });
      }}
    >
      <Field
        label="Minutes"
        inputMode="numeric"
        maxLength={4}
        className="min-h-11 w-20"
        placeholder="0"
        value={minutes}
        onChange={(e) => setMinutes(e.target.value)}
      />
      <Field
        label="Seconds"
        inputMode="numeric"
        maxLength={2}
        className="min-h-11 w-20"
        placeholder="00"
        value={seconds}
        onChange={(e) => setSeconds(e.target.value)}
      />
      <Action type="submit" disabled={!valid}>
        <Timer aria-hidden />
        Start timer
      </Action>
      {!valid && (minutes || seconds) && (
        <p className={muted}>Use up to 24 hours, with seconds from 0 to 59.</p>
      )}
    </form>
  );
}

function TimerRow({
  timer,
  onChange,
  onJump,
}: {
  timer: WorkTimer;
  onChange: (timer?: WorkTimer) => void;
  onJump: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const left = remainingMs(timer, now);
  const running = left > 0 && "until" in timer.clock;

  useEffect(() => {
    if (!running) return;
    const refresh = () => setNow(Date.now());
    const tick = window.setInterval(refresh, TICK_MS);

    document.addEventListener("visibilitychange", refresh);

    return () => {
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [running]);

  return (
    <div className={actions}>
      <Action variant="ghost" onClick={onJump}>
        Step {timer.step + 1}
      </Action>
      {left === 0 ? (
        <strong role="status">Time’s up</strong>
      ) : (
        <span className="font-mono text-xl tabular-nums" role="timer">
          {timerLabel(left)}
        </span>
      )}
      <Action
        onClick={() => {
          const at = Date.now();

          setNow(at);
          onChange(
            left ? toggleTimer(timer, at) : { ...timer, clock: { until: at + timer.durationMs } }
          );
        }}
      >
        {running ? <Pause aria-hidden /> : <Play aria-hidden />}
        {running ? "Pause" : left ? "Resume" : "Restart"}
      </Action>
      <Action
        variant="ghost"
        className="size-11"
        aria-label={`Clear step ${timer.step + 1} timer`}
        onClick={() => onChange()}
      >
        <X aria-hidden />
      </Action>
    </div>
  );
}

type SessionPatch = Partial<Pick<WorkSession, "notes" | "checked" | "step" | "timers">>;

export function Cooking({
  recipe,
  session,
  versionNumber,
  onChange,
  onClose,
  onRevise,
}: {
  recipe: RecipeCardBody;
  session: WorkSession;
  versionNumber: number;
  onChange: (patch: SessionPatch) => void;
  onClose: (discard: boolean) => void;
  onRevise?: () => void;
}) {
  const [ending, setEnding] = useState<"finish" | "discard" | null>(null);
  const { checked, step, timers } = session;
  const instruction = recipe.steps[step]!;
  const last = step === recipe.steps.length - 1;

  return (
    <div className="grid min-w-0 items-start gap-stack-xl @3xl:grid-cols-3">
      <div className="min-w-0 space-y-stack-lg @3xl:col-span-2">
        <p className={muted}>
          Cooking version {versionNumber} · {recipe.title}
          {recipe.servings && ` · Serves ${recipe.servings}`}
        </p>
        <div className="space-y-stack-md" aria-live="polite">
          <h2 className="text-sm font-medium">
            Step {step + 1} of {recipe.steps.length}
          </h2>
          <p className={heading}>{instruction}</p>
        </div>
        <div className={actions}>
          <Action disabled={step === 0} onClick={() => onChange({ step: step - 1 })}>
            <ArrowLeft aria-hidden />
            Back
          </Action>
          {last ? (
            <Action variant="default" onClick={() => setEnding("finish")}>
              Finish cooking
            </Action>
          ) : (
            <Action variant="default" onClick={() => onChange({ step: step + 1 })}>
              Next step
              <ArrowRight aria-hidden />
            </Action>
          )}
        </div>
        <div className={panel}>
          {timers.map((timer) => (
            <TimerRow
              key={timer.step}
              timer={timer}
              onJump={() => onChange({ step: timer.step })}
              onChange={(next) =>
                onChange({
                  timers: next
                    ? timers.map((t) => (t.step === timer.step ? next : t))
                    : timers.filter((t) => t.step !== timer.step),
                })
              }
            />
          ))}
          {!timers.some((timer) => timer.step === step) && (
            <NewTimer
              key={step}
              text={instruction}
              step={step}
              onStart={(timer) => onChange({ timers: [...timers, timer] })}
            />
          )}
          <p className={muted}>
            Timers follow the clock. Alerts are visual, only while this view is open.
          </p>
        </div>
        <Note
          label="Notes for this cook"
          value={session.notes}
          placeholder="What did you notice?"
          onChange={(e) => onChange({ notes: e.target.value })}
        />
        <details>
          <summary className={disclosure}>Try a tiny experiment</summary>
          <p className={muted}>
            Set aside two bites or sips. Change one thing in just one of them. Which would you
            finish?
          </p>
        </details>
        <div className={actions}>
          {onRevise && <Action onClick={onRevise}>Edit a copy</Action>}
          {!last && (
            <Action variant="ghost" onClick={() => setEnding("finish")}>
              Finish cooking
            </Action>
          )}
          <Action variant="ghost" onClick={() => setEnding("discard")}>
            Discard cook
          </Action>
        </div>
        {ending && (
          <div className={panel}>
            <p>
              {ending === "finish"
                ? "Stop timers and keep this cook with its notes?"
                : "Remove this cook, its timers and notes? Your recipe will stay."}
            </p>
            <div className={actions}>
              <Action variant="default" onClick={() => onClose(ending === "discard")}>
                {ending === "finish" ? "Keep cook" : "Remove cook"}
              </Action>
              <Action onClick={() => setEnding(null)}>Keep cooking</Action>
            </div>
          </div>
        )}
      </div>
      <aside className={panel}>
        <h3 className="font-medium">Ingredients</h3>
        <ul>
          {recipe.ingredients.map((ingredient, index) => (
            <li key={index}>
              <label className="flex min-h-11 cursor-pointer items-center gap-inline-md text-sm wrap-anywhere">
                <input
                  className="organic-focus size-5 shrink-0 accent-foreground"
                  type="checkbox"
                  checked={checked.includes(index)}
                  onChange={(e) =>
                    onChange({
                      checked: e.target.checked
                        ? [...checked, index]
                        : checked.filter((i) => i !== index),
                    })
                  }
                />
                {recipeIngredientToText(ingredient)}
              </label>
            </li>
          ))}
        </ul>
        {recipe.equipment?.length ? <p className={muted}>{recipe.equipment.join(" · ")}</p> : null}
        {recipe.notes && <p className={muted}>{recipe.notes}</p>}
        <details>
          <summary className={disclosure}>All steps</summary>
          {recipe.steps.map((text, i) => (
            <button
              key={i}
              type="button"
              className="organic-focus block min-h-11 rounded-lg py-inset-sm text-left text-sm wrap-anywhere"
              onClick={() => onChange({ step: i })}
            >
              {i + 1}. {text}
            </button>
          ))}
        </details>
      </aside>
    </div>
  );
}
