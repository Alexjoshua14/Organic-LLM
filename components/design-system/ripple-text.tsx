"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import {
  createRippleTextGate,
  quietRippleText,
  rippleTextCanAnimate,
  rippleTextIsNew,
  rippleTextTailStart,
  seeRippleText,
  segmentGraphemes,
  type RippleTextGate,
} from "./ripple-text-gate";
import {
  RIPPLE_TEXT_ACTIVE_MS,
  RIPPLE_TEXT_COOLING_MS,
  RIPPLE_TEXT_ENTRANCE_MS,
  RIPPLE_TEXT_REVEAL_MS,
  rippleTextStaggerMs,
  type RippleTextPace,
} from "./ripple-text-timing";

import "@/styles/RippleText.css";

const GateContext = createContext<RippleTextGate | null>(null);
/** When the container around a line started its entrance, if it is entering. */
const EntranceContext = createContext<number | null>(null);

/** The timing `styles/RippleText.css` reads, from the module that defines it. */
const TIMING = {
  "--ripple-reveal": `${RIPPLE_TEXT_REVEAL_MS}ms`,
  "--ripple-cooling": `${RIPPLE_TEXT_COOLING_MS}ms`,
  "--ripple-entrance": `${RIPPLE_TEXT_ENTRANCE_MS}ms`,
} as CSSProperties;

const STILL = "(prefers-reduced-motion: reduce), (forced-colors: active)";

function motionPreferenceAllowsRipple() {
  return typeof window !== "undefined" && !window.matchMedia?.(STILL).matches;
}

/** Whether `key` is arriving while the person watches, with motion they allow. */
function arrives(gate: RippleTextGate | null, key: string): boolean {
  return motionPreferenceAllowsRipple() &&
    rippleTextIsNew(gate, key, Date.now(), document.visibilityState === "hidden");
}

/**
 * The gate for one surface's `RippleText`. Nothing rendered before `ready` (the surface's first
 * data) ripples, and nothing ripples for a moment after the tab returns.
 */
export function useRippleTextGate(ready: boolean): RippleTextGate {
  const [gate] = useState(createRippleTextGate);

  useEffect(() => {
    // Lines inside mark what they rendered as seen before this runs, so the first data stays still.
    if (ready) gate.armed = true;
  }, [gate, ready]);

  useEffect(() => {
    const returned = () => {
      if (document.visibilityState === "visible") quietRippleText(gate, Date.now());
    };

    document.addEventListener("visibilitychange", returned);

    return () => document.removeEventListener("visibilitychange", returned);
  }, [gate]);

  return gate;
}

/** Lets the `RippleText` inside ripple. Without a scope, a line is plain text. */
export function RippleTextScope({ gate, children }: { gate: RippleTextGate; children: ReactNode }) {
  return <GateContext.Provider value={gate}>{children}</GateContext.Provider>;
}

/** Call as the person changes what a view shows (a tab, a page), so its lines don't ripple. */
export function useRippleTextQuiet(): () => void {
  const gate = useContext(GateContext);

  return useCallback(() => {
    if (gate) quietRippleText(gate, Date.now());
  }, [gate]);
}

/**
 * A container, such as a new row, that fades in and rises when it arrives while the person
 * watches. Scope `entranceKey` to what the container belongs to (its turn, its card). A
 * `RippleText` inside ripples once the entrance is done.
 */
export function RippleTextEntrance({
  as: Component = "div",
  entranceKey,
  className,
  children,
}: {
  as?: "div" | "li" | "section";
  entranceKey: string;
  className?: string;
  children: ReactNode;
}) {
  const gate = useContext(GateContext);
  const [enteredAt] = useState(() => (arrives(gate, entranceKey) ? Date.now() : null));

  useEffect(() => {
    if (gate) seeRippleText(gate, entranceKey);
  }, [gate, entranceKey]);

  return (
    <EntranceContext.Provider value={enteredAt}>
      <Component
        className={className}
        data-ripple-entrance={enteredAt === null ? undefined : ""}
        style={enteredAt === null ? undefined : TIMING}
      >
        {children}
      </Component>
    </EntranceContext.Provider>
  );
}

/** A grapheme on screen; `delayMs` null when it shows plain. Its delay never changes once set. */
type Glyph = { id: string; grapheme: string; delayMs: number | null };

type Wave = {
  key: string;
  text: string;
  glyphs: Glyph[];
  /** Bumps with each batch, so the settle timer restarts. */
  batch: number;
  active: boolean;
  /** A stream can keep revealing fresh text after its preceding batch has settled. */
  canContinue: boolean;
  /**
   * Once a line has rippled it keeps its screen-reader text and hidden visual layer, settled or
   * not, so a live region around it isn't announced again when it settles.
   */
  split: boolean;
};

function nextWave(
  wave: Wave | null,
  key: string,
  text: string,
  ripple: boolean,
  canContinue: boolean,
  pace: RippleTextPace,
  offsetMs: number
): Wave {
  if (!ripple || !text) {
    return { key, text, glyphs: [], batch: wave?.batch ?? 0, active: false, canContinue, split: !!wave?.split };
  }
  const batch = (wave?.batch ?? 0) + 1;
  const graphemes = segmentGraphemes(text);
  // A stream that extends the line keeps what is shown, and its delays, and ripples the tail.
  const shown = wave?.active
    ? wave.glyphs
    : segmentGraphemes(wave?.text ?? "").map((grapheme, index) => ({
        id: `plain:${index}`,
        grapheme,
        delayMs: null,
      }));
  const tail = wave
    ? rippleTextTailStart(
        shown.map((glyph) => glyph.grapheme),
        graphemes
      )
    : null;
  const from = tail ?? 0;
  const stagger = rippleTextStaggerMs(graphemes.length - from, pace);

  return {
    key,
    text,
    glyphs: [
      ...shown.slice(0, from),
      ...graphemes.slice(from).map((grapheme, index) => ({
        id: `${batch}:${index}`,
        grapheme,
        delayMs: offsetMs + index * stagger,
      })),
    ],
    batch,
    active: true,
    canContinue,
    split: true,
  };
}

function renderGlyphs(glyphs: Glyph[]): ReactNode[] {
  const nodes: ReactNode[] = [];
  let plain = "";
  let plainKey = "";

  for (const glyph of glyphs) {
    if (glyph.delayMs === null) {
      if (!plain) plainKey = glyph.id;
      plain += glyph.grapheme;
      continue;
    }
    if (plain) nodes.push(<span key={plainKey}>{plain}</span>);
    plain = "";
    nodes.push(
      <span
        key={glyph.id}
        className="ripple-text-glyph"
        style={{ "--ripple-delay": `${glyph.delayMs}ms` } as CSSProperties}
      >
        {glyph.grapheme}
      </span>
    );
  }
  if (plain) nodes.push(<span key={plainKey}>{plain}</span>);

  return nodes;
}

/**
 * A line that ripples in when it arrives while the person watches: each grapheme fades in, lit in
 * Lumen ink, and cools to the line's colour, then the line settles to plain text. Inside a
 * `RippleTextScope` only. It ripples once per `rippleKey` (default: the text), so scope the key
 * to what the line belongs to, such as its turn, and keep counters out of it. Text that extends
 * the line, as a stream does, keeps what is shown and ripples only the new tail. Reduced motion
 * and forced colours show the text at once.
 *
 * Screen readers get the text once, from a visually hidden copy; the glyphs are `aria-hidden`.
 * `aria-label` would not do: ARIA prohibits naming a generic `span` or `p`, and a live region
 * announces text in the DOM, not a label.
 */
export function RippleText({
  text,
  rippleKey = text,
  pace = "status",
  as: Component = "span",
  className,
}: {
  text: string;
  rippleKey?: string;
  pace?: RippleTextPace;
  as?: "span" | "p";
  className?: string;
}) {
  const gate = useContext(GateContext);
  const enteredAt = useContext(EntranceContext);
  const offset = () =>
    enteredAt === null ? 0 : Math.max(0, enteredAt + RIPPLE_TEXT_ENTRANCE_MS - Date.now());
  const [wave, setWave] = useState(() => {
    const fresh = arrives(gate, rippleKey);

    return nextWave(null, rippleKey, text, fresh, fresh, pace, offset());
  });

  if (wave.key !== rippleKey || wave.text !== text) {
    const newLine = wave.key !== rippleKey;
    const canContinue = newLine ? arrives(gate, rippleKey) : wave.canContinue;
    const ripple = canContinue && (newLine || (
      text.startsWith(wave.text) && motionPreferenceAllowsRipple() &&
      rippleTextCanAnimate(gate, Date.now(), document.visibilityState === "hidden")
    ));

    setWave(nextWave(wave, rippleKey, text, ripple, canContinue, pace, offset()));
  }

  useEffect(() => {
    if (gate) seeRippleText(gate, rippleKey);
  }, [gate, rippleKey]);

  useEffect(() => {
    if (!wave.active) return;
    const settle = window.setTimeout(
      () =>
        setWave((current) =>
          current.batch === wave.batch ? { ...current, glyphs: [], active: false } : current
        ),
      RIPPLE_TEXT_ACTIVE_MS
    );

    return () => window.clearTimeout(settle);
  }, [wave.active, wave.batch]);

  if (!wave.split) return <Component className={className}>{text}</Component>;

  return (
    <Component className={className} style={TIMING}>
      <span className="sr-only select-none">{text}</span>
      <span aria-hidden>{wave.active ? renderGlyphs(wave.glyphs) : text}</span>
    </Component>
  );
}
