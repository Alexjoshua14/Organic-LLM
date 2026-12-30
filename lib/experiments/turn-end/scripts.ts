/**
 * Synthetic spoken turns for the end-of-turn experiment. Each segment is followed by a pause
 * labelled mid-thought or finished; the last segment's pause is open-ended (the speaker stopped).
 */

import type { PauseLabel } from "./score";

export type ScriptSegment = { text: string; pauseMs: number | null; label: PauseLabel };

export const TURN_SCRIPTS = [
  {
    id: "trip",
    label: "Trip",
    segments: [
      { text: "So I was thinking about the trip, and", pauseMs: 900, label: "mid" },
      { text: "maybe we should go to Porto first", pauseMs: 650, label: "mid" },
      { text: "instead of Lisbon. What do you think?", pauseMs: null, label: "done" },
    ],
  },
  {
    id: "list",
    label: "List",
    segments: [
      { text: "Add milk, eggs,", pauseMs: 700, label: "mid" },
      { text: "um, the oat one,", pauseMs: 1100, label: "mid" },
      { text: "and some bread to the list.", pauseMs: null, label: "done" },
    ],
  },
  {
    id: "short",
    label: "Short answer",
    segments: [{ text: "Yes, go ahead.", pauseMs: null, label: "done" }],
  },
  {
    id: "debug",
    label: "Debugging",
    segments: [
      {
        text: "The build fails on the Pi but not on my laptop, and I think it's",
        pauseMs: 1300,
        label: "mid",
      },
      { text: "the lockfile", pauseMs: 600, label: "mid" },
      {
        text: "or maybe the Node version. Can you check which one it is?",
        pauseMs: null,
        label: "done",
      },
    ],
  },
] as const satisfies readonly { id: string; label: string; segments: readonly ScriptSegment[] }[];

export type TurnScriptId = (typeof TURN_SCRIPTS)[number]["id"];
