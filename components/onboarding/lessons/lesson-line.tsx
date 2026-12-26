"use client";

import type { LessonPart } from "@/lib/onboarding/lessons";

import { BrainCircuit, GlobeIcon } from "lucide-react";
import { Fragment } from "react";

/** One keycap. `pressed` lights it (after the echo delay in CSS). */
export function LessonKeycap({ label, pressed = false }: { label: string; pressed?: boolean }) {
  return (
    <kbd className="composer-lesson-keycap" data-pressed={pressed ? "" : undefined}>
      {label}
    </kbd>
  );
}

/**
 * A lesson line: text, keycaps (lit while the matching key is held), and the composer's own
 * chip icons. Screen readers get the same words in plain text (keys named, icons silent) from
 * the tab and the layer's live region, so the visual line is hidden from them.
 */
export function LessonLine({
  parts,
  pressed,
}: {
  parts: readonly LessonPart[];
  pressed?: ReadonlySet<string>;
}) {
  return (
    <span aria-hidden className="composer-lesson-line">
      {parts.map((part, index) => {
        if ("text" in part) return <Fragment key={index}>{part.text}</Fragment>;
        if ("code" in part) return <code key={index}>{part.code}</code>;
        if ("keys" in part) {
          return (
            <span key={index} className="composer-lesson-keys">
              {part.keys.map((cap) => (
                <LessonKeycap key={cap} label={cap} pressed={pressed?.has(cap)} />
              ))}
            </span>
          );
        }

        return part.icon === "search" ? (
          <GlobeIcon key={index} className="composer-lesson-icon" />
        ) : (
          <BrainCircuit key={index} className="composer-lesson-icon" />
        );
      })}
    </span>
  );
}
