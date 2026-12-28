"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { ChoicePicker } from "@/components/design-system/choice-picker";
import { SubmitKeycaps } from "@/components/onboarding/submit-keycaps";
import { Button } from "@/components/third-party/ui/button";
import { useSubmitOnEnter } from "@/hooks/use-mobile";
import { useIsApplePlatform } from "@/hooks/use-onboarding";
import { useSubmitBinding } from "@/hooks/use-submit-binding";
import {
  chordFromEvent,
  formatSubmitBinding,
  isImeComposing,
  KeyChordSchema,
  resolveSubmitBinding,
  SUBMIT_PRESETS,
  validateSubmitSteps,
  type KeyChord,
  type SubmitPreset,
} from "@/lib/core-input/submit-binding";
import { setSettings } from "@/lib/user-settings";
import { cn } from "@/lib/utils";

const CUSTOM = "custom";

const PRESET_DESCRIPTIONS: Record<SubmitPreset, string> = {
  "shift-enter": "Default. Enter adds a new line.",
  enter: "Shift+Enter adds a new line.",
  "mod-enter": "Enter adds a new line.",
};

function presetLabel(preset: SubmitPreset, apple: boolean): string {
  return formatSubmitBinding(resolveSubmitBinding({ kind: "preset", preset }), apple);
}

function isPreset(value: string): value is SubmitPreset {
  return (SUBMIT_PRESETS as readonly string[]).includes(value);
}

/**
 * Settings → Chats: the key that sends a message in Arcadia. A preset, or a custom key recorded
 * from real presses (one combination, or two in a row). Recorded keys are validated before they
 * can be saved, and the reason is shown when they can't.
 */
export function SubmitKeySetting() {
  const apple = useIsApplePlatform();
  // Touch keyboards have no send key: Return adds a line and the send button sends.
  const keyboard = useSubmitOnEnter();
  const binding = useSubmitBinding();
  // The custom keys being recorded; null when the recorder is closed.
  const [draft, setDraft] = useState<KeyChord[] | null>(null);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  const helpId = useId();
  const statusId = useId();

  // Safari doesn't focus a button when it's clicked, and Change keys starts from another button.
  // Focus the recorder so Tab moves on from it and leaving it stops recording.
  useEffect(() => {
    if (recording) recorderRef.current?.focus();
  }, [recording]);

  // Listen on the window, ahead of the app's own shortcuts: a key pressed here is being
  // recorded, so it must not also open something (⌘K) or close the page behind it (Esc).
  useEffect(() => {
    if (!recording) return;

    function record(event: KeyboardEvent) {
      // Tab still moves focus (never a keyboard trap); leaving the field stops recording.
      if (isImeComposing(event) || event.key === "Tab") return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setRecording(false);

        return;
      }
      const chord = chordFromEvent(event);

      // A modifier on its own, or an unusable key: keep listening.
      if (!chord) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      const parsed = KeyChordSchema.safeParse(chord);

      if (!parsed.success) return;
      const previous = draft ?? [];
      const sequence = validateSubmitSteps([...previous, parsed.data], { apple });
      // After a combination that can't be used at all, the next press is a fresh try.
      const retry =
        previous.length === 1 &&
        !validateSubmitSteps(previous, { apple }).ok &&
        !sequence.ok &&
        sequence.step === 0;
      const next = retry ? [parsed.data] : [...previous, parsed.data];

      setDraft(next);
      if (next.length === 2) setRecording(false);
    }

    window.addEventListener("keydown", record, true);

    return () => window.removeEventListener("keydown", record, true);
  }, [apple, draft, recording]);

  const validation = draft?.length ? validateSubmitSteps(draft, { apple }) : null;
  const draftLabel = draft?.length ? formatSubmitBinding({ steps: draft }, apple) : "";
  const example = apple ? "⌃X then ⌃S" : "Ctrl+X then Ctrl+S";

  const options = [
    ...SUBMIT_PRESETS.map((preset) => ({
      value: preset,
      label: presetLabel(preset, apple),
      labelContent: (
        <SubmitKeycaps
          apple={apple}
          steps={resolveSubmitBinding({ kind: "preset", preset }).steps}
        />
      ),
      description: PRESET_DESCRIPTIONS[preset],
    })),
    {
      value: CUSTOM,
      label: binding.id === "custom" ? `Custom: ${formatSubmitBinding(binding, apple)}` : "Custom",
      labelContent:
        binding.id === "custom" ? <SubmitKeycaps apple={apple} steps={binding.steps} /> : undefined,
      description: "Record a shortcut or a two-step sequence.",
    },
  ];

  function startRecording() {
    setDraft([]);
    setRecording(true);
  }

  function closeRecorder() {
    setDraft(null);
    setRecording(false);
  }

  function choose(value: string) {
    if (value === CUSTOM) {
      setDraft([]);
      setRecording(false);

      return;
    }
    if (!isPreset(value)) return;
    // The default is stored as "unset", so it follows the surface's default.
    setSettings({
      submitBinding: value === "shift-enter" ? undefined : { kind: "preset", preset: value },
    });
    closeRecorder();
  }

  function save() {
    if (!draft?.length || !validation?.ok) return;
    setSettings({ submitBinding: { kind: "custom", steps: draft } });
    closeRecorder();
  }

  function reset() {
    setSettings({ submitBinding: undefined });
    closeRecorder();
  }

  const status = (() => {
    if (!draft) return "";
    if (!draft.length) return recording ? "Listening. Press your key combination." : "";
    if (validation && !validation.ok) return validation.reason;
    const warnings = validation?.warnings.join(" ") ?? "";

    if (recording) {
      return `${draftLabel}. Press a second combination for a sequence, or save. ${warnings}`;
    }

    return `${draftLabel}. ${warnings}`;
  })().trim();

  if (!keyboard) return null;

  return (
    <section className="space-y-stack-sm">
      <div className="space-y-stack-xs">
        <h3 className="text-sm font-medium text-foreground">Arcadia send key</h3>
        <p className="text-sm text-muted-foreground" id={descriptionId}>
          Choose a shortcut for sending messages. You can always use the send button.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-inline-sm">
        <ChoicePicker
          className="w-full max-w-xs"
          hideLabel
          label="Send key"
          options={options}
          value={draft ? CUSTOM : binding.id}
          onValueChange={choose}
        />
        {binding.id === "custom" && !draft ? (
          <Button className="min-h-11" type="button" variant="outline" onClick={startRecording}>
            Change keys
          </Button>
        ) : null}
        {binding.userSet ? (
          <Button
            aria-label="Reset to default"
            className="min-h-11 gap-inline-xs text-muted-foreground"
            type="button"
            variant="ghost"
            onClick={reset}
          >
            <RotateCcw aria-hidden className="size-3.5" /> Reset
          </Button>
        ) : null}
      </div>

      {draft ? (
        <div className="space-y-stack-sm rounded-xl border border-border/60 p-inset-md">
          <p className="text-xs text-muted-foreground" id={helpId}>
            Hold {apple ? "⌘ or ⌃" : "Ctrl"} with a letter, number or punctuation key. Press a
            second combination right after it for a two-step sequence, like {example}. Esc stops
            recording.
          </p>
          <button
            ref={recorderRef}
            aria-describedby={`${helpId} ${statusId}`}
            aria-label={recording ? "Recording: press your send keys" : "Record send keys"}
            aria-pressed={recording}
            className={cn(
              "organic-focus organic-lumen-interactive flex min-h-11 w-full cursor-pointer items-center rounded-lg border border-border/60 bg-background px-inset-md text-left text-sm text-foreground sm:max-w-xs",
              // Listening holds Lumen however it was started: a click shows no keyboard focus.
              recording && "shadow-(--organic-focus-glow)"
            )}
            type="button"
            onBlur={() => setRecording(false)}
            onClick={startRecording}
          >
            {draft.length ? (
              <SubmitKeycaps apple={apple} steps={draft} />
            ) : (
              <span className="text-muted-foreground">
                {recording ? "Press keys…" : "Record keys"}
              </span>
            )}
          </button>
          <p
            aria-live="polite"
            className={
              validation && !validation.ok
                ? "text-xs text-destructive"
                : "text-xs text-muted-foreground"
            }
            id={statusId}
          >
            {status}
          </p>
          <div className="flex flex-wrap gap-inline-sm">
            <Button className="min-h-11" disabled={!validation?.ok} type="button" onClick={save}>
              Save
            </Button>
            <Button className="min-h-11" type="button" variant="ghost" onClick={closeRecorder}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
