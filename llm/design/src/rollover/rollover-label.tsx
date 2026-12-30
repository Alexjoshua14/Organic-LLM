import type { CSSProperties } from "react";

export type RolloverLabelProps = {
  /** The wording while the toggle is closed, e.g. "Show more". */
  closed: string;
  /** The wording while the toggle is open, e.g. "Show less". */
  opened: string;
  open: boolean;
};

function sharedStart(a: string, b: string): number {
  let i = 0;

  while (i < a.length && a[i] === b[i]) i++;

  return i;
}

/** `start` is where the word sits in the label, so a ripple runs on across words. */
function Letters({ text, start = 0, side }: { text: string; start?: number; side?: string }) {
  return (
    <span className="rollover-word" data-side={side}>
      {Array.from(text).map((letter, index) => (
        <span
          key={index}
          className="rollover-letter"
          style={
            {
              "--cl-rollover-letter": index,
              "--cl-rollover-place": start + index,
            } as CSSProperties
          }
        >
          {letter}
        </span>
      ))}
    </span>
  );
}

/**
 * A toggle's label that ripples on hover and rolls from one wording to the other when toggled.
 * What both share stays put ("Show"). It must be the button's direct child, and needs
 * `rollover.css`. Screen readers get the current wording as plain text.
 */
export function RolloverLabel({ closed, opened, open }: RolloverLabelProps) {
  const shared = sharedStart(closed, opened);

  return (
    <>
      <span className="rollover-name">{open ? opened : closed}</span>
      <span aria-hidden className="rollover-label" data-open={open}>
        <Letters text={closed.slice(0, shared)} />
        <span className="rollover-swap">
          <Letters side="closed" start={shared} text={closed.slice(shared)} />
          <Letters side="open" start={shared} text={opened.slice(shared)} />
        </span>
      </span>
    </>
  );
}
