import type { CSSProperties } from "react";

import "./rolling-label.css";

function sharedStart(a: string, b: string): number {
  let i = 0;

  while (i < a.length && a[i] === b[i]) i++;

  return i;
}

/** `start` is where the word sits in the label, so a ripple runs on across words. */
function Letters({ text, start = 0, side }: { text: string; start?: number; side?: string }) {
  return (
    <span className="rolling-label-word" data-side={side}>
      {Array.from(text).map((letter, index) => (
        <span
          key={index}
          className="rolling-label-letter"
          style={{ "--letter": index, "--place": start + index } as CSSProperties}
        >
          {letter}
        </span>
      ))}
    </span>
  );
}

/**
 * A toggle's label that ripples on hover and rolls from one wording to the other when toggled.
 * What both share stays put ("Show"). It must be the button's direct child. Screen readers get the
 * current wording as plain text.
 */
export function RollingLabel({
  closed,
  opened,
  open,
}: {
  closed: string;
  opened: string;
  open: boolean;
}) {
  const shared = sharedStart(closed, opened);

  return (
    <>
      <span className="sr-only">{open ? opened : closed}</span>
      <span aria-hidden className="rolling-label" data-open={open}>
        <Letters text={closed.slice(0, shared)} />
        <span className="rolling-label-swap">
          <Letters side="closed" start={shared} text={closed.slice(shared)} />
          <Letters side="open" start={shared} text={opened.slice(shared)} />
        </span>
      </span>
    </>
  );
}
