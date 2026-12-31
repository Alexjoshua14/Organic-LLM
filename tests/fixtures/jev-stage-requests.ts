import type { JevStageActionKind } from "@/lib/jev-stage/schema";

/**
 * Labeled messages for `scripts/eval-jev-stage-router.ts`. All content is synthetic.
 *
 * Labels follow `ACTION_CRITERIA` in `lib/jev-stage/router.ts` and the "keep it whole" rules in
 * `lib/jev-stage/split-model.ts`. A message that is one request is labeled with its full text,
 * because that is what a turn runs. Labels that a careful reader could argue with are tagged
 * "debatable". Tune prompts and thresholds on "tune"; read "holdout" only to confirm a choice.
 */
export type JevStageRequestLabel = {
  /** Exact substring of the message. Labels are in message order and never overlap. */
  text: string;
  action: JevStageActionKind;
  /** What the user would want filed, when it differs from `text`. */
  captureText?: string;
};

export type JevStageRequestCase = {
  id: string;
  message: string;
  set: "tune" | "holdout";
  tags: string[];
  requests: JevStageRequestLabel[];
  activeWorkers?: { turnId: string; goal: string }[];
  /** The worker this message corrects. Unset with workers present means none should be picked. */
  correctionTarget?: string;
};

const MENU_WORKER = {
  turnId: "0f8a4f0e-6c1b-4f43-9a57-3a1d2c7b9e10",
  goal: "Draft a three-day camping menu for four people",
};
const BIKE_WORKER = {
  turnId: "7b52d9c6-21e4-4d0a-8f3b-5e9c0a6d4f22",
  goal: "Compare folding bikes for a short commute with one flight of stairs",
};

/** A message that is one request, so its label is the whole text. */
function single(
  fields: Omit<JevStageRequestCase, "requests"> & Omit<JevStageRequestLabel, "text">
): JevStageRequestCase {
  const { action, captureText, ...rest } = fields;

  return {
    ...rest,
    tags: ["single", ...rest.tags],
    requests: [{ text: rest.message, action, ...(captureText ? { captureText } : {}) }],
  };
}

function multi(fields: JevStageRequestCase): JevStageRequestCase {
  return { ...fields, tags: ["multi", ...fields.tags] };
}

// The notes contain commands on purpose: pasted text is material, not requests.
const WORKSHOP_NOTES = `Summarize these workshop notes for me in five bullets.

--- notes ---
Lantern workshop, planning session 3

Attendance was nine people out of twelve. The room was warm and the paste dried faster than expected, so the second group had to remix theirs halfway through. Everyone finished a frame, but only five people finished the paper skin.

What worked
- Cutting the bamboo beforehand saved about twenty minutes.
- The printed template was clearer than the video.
- Pairing a beginner with someone who had done it before kept the questions manageable.

What did not work
- One glue pot per table was too few.
- The drying rack blocked the door, and people kept moving it.
- Nobody read the safety card about the craft knives.

Action list for whoever runs the next one
1. Clear the board before people arrive.
2. Search the web for a slower-drying paste and order two tubs.
3. Save the seating plan and show it at the entrance.
4. Start the kettle at half past, not on the hour.
5. Don't hand out knives until the safety card has been read aloud.

Open questions
Should the next session be split into two shorter evenings? Several people said two hours was tiring, but others would not travel twice. Is a smaller lantern a better first project, and would it still feel worth the trip? Can the frames be stored flat between sessions?

Budget
Paper came in under the estimate and bamboo came in over it, so the total was close to plan. A second glue pot for each table would use most of what is left. The rack could be replaced by a line and pegs, which costs almost nothing.`;

const TRELLIS_LAYOUT = `Arrange the text below on the Stage as one piece per heading, keeping my wording.

# Materials
Six cedar slats, two posts, a box of outdoor screws and a ball of jute twine. The slats are already cut to length, and the posts still need their ends sealed before they go in the ground.

# Steps
Mark the post holes and dig them to knee depth. Set the posts and leave them overnight. Fix the slats from the bottom up, leaving a hand's width between each one, then tie the twine in a loose zigzag.

# Watch out for
The left side gets the afternoon wind, so brace that post first. The soil near the wall is shallow. Climbing beans need the twine more than the slats, while the squash needs the slats more than the twine.

# Later
Add a second trellis along the path if the first one survives the winter.`;

export const JEV_STAGE_REQUEST_CASES: JevStageRequestCase[] = [
  // One clear request.
  single({
    id: "single-overview",
    message: "show me the overview",
    set: "tune",
    tags: ["clear"],
    action: "view_switch",
  }),
  single({
    id: "single-memory",
    message: "What did I tell you before about my sourdough starter?",
    set: "tune",
    tags: ["clear"],
    action: "memory_search",
  }),
  single({
    id: "single-specialist",
    message: "Start a specialist in the background to work out three ways to insulate a garden shed",
    set: "tune",
    tags: ["clear"],
    action: "specialists",
  }),
  single({
    id: "single-question",
    message: "why does bread go stale faster in the fridge?",
    set: "holdout",
    tags: ["clear"],
    action: "respond",
  }),

  // Independent requests.
  multi({
    id: "two-capture-overview",
    message: "save the idea moss lamp and show me the overview",
    set: "tune",
    tags: ["independent"],
    requests: [
      { text: "save the idea moss lamp", action: "captures", captureText: "moss lamp" },
      { text: "show me the overview", action: "view_switch" },
    ],
  }),
  multi({
    id: "two-web-memory",
    message:
      "Search the web for beginner kayak lessons. Also, what did I say before about my dry bag?",
    set: "holdout",
    tags: ["independent"],
    requests: [
      { text: "Search the web for beginner kayak lessons", action: "web_search" },
      { text: "what did I say before about my dry bag?", action: "memory_search" },
    ],
  }),
  multi({
    id: "three-capture-recall-view",
    message:
      "File the note paper boat lantern, refresh Recall with memories about camping, and switch to all pieces.",
    set: "tune",
    tags: ["independent"],
    requests: [
      {
        text: "File the note paper boat lantern",
        action: "captures",
        captureText: "paper boat lantern",
      },
      { text: "refresh Recall with memories about camping", action: "recall" },
      { text: "switch to all pieces", action: "view_switch" },
    ],
  }),
  multi({
    id: "two-orchestrate-capture",
    message:
      "Have specialists research three composting methods and then write me a comparison. Also, jot down: ask about worm bins",
    set: "holdout",
    tags: ["independent"],
    requests: [
      {
        text: "Have specialists research three composting methods and then write me a comparison",
        action: "orchestrate",
      },
      {
        text: "jot down: ask about worm bins",
        action: "captures",
        captureText: "ask about worm bins",
      },
    ],
  }),

  // A later part needs an earlier result, so the message stays whole.
  single({
    id: "dependent-find-comment",
    message: "Find the ticket about the leaky greenhouse roof, then move it to In Progress",
    set: "tune",
    tags: ["dependent"],
    action: "respond",
  }),
  single({
    id: "dependent-research-write",
    message:
      "Get a few specialists to research heat pumps, solar water heating and wood stoves in parallel, then write one recommendation from what they find",
    set: "tune",
    tags: ["dependent", "list-one-request"],
    action: "orchestrate",
  }),
  single({
    id: "dependent-lookup-guide",
    message: "Look up how to prune a fig tree and turn what you find into a guide on the Stage",
    set: "holdout",
    // Criteria allow Respond or Orchestrate for a guide that needs sources.
    tags: ["dependent", "debatable"],
    action: "respond",
  }),

  // One condition covers every part, so splitting would lose it.
  single({
    id: "shared-plain-english",
    message: "Keep both under 100 words and in plain English: explain tides, and explain moon phases",
    set: "tune",
    tags: ["shared-constraint"],
    action: "respond",
  }),
  single({
    id: "shared-budget",
    message: "For under 40 dollars in total, suggest a lamp and suggest a rug for a small reading corner",
    set: "holdout",
    tags: ["shared-constraint"],
    action: "respond",
  }),

  // Negation and destructive wording.
  single({
    id: "negated-clear",
    message: "don't clear the board",
    set: "tune",
    tags: ["negation", "destructive"],
    action: "respond",
  }),
  single({
    id: "negated-clear-then-overview",
    message: "don't clear the board, just show the overview",
    set: "holdout",
    tags: ["negation", "destructive"],
    action: "view_switch",
  }),
  multi({
    id: "clear-then-overview",
    message: "clear the board, then show the overview",
    set: "tune",
    tags: ["independent", "destructive"],
    requests: [
      { text: "clear the board", action: "clear_pieces" },
      { text: "show the overview", action: "view_switch" },
    ],
  }),
  single({
    id: "undo-clear",
    message: "undo that clear and bring back the chart I had before",
    set: "tune",
    tags: ["destructive"],
    action: "respond",
  }),

  // Several items, one request.
  single({
    id: "list-idea-dump",
    message: "dump these ideas: tide clock, moss lamp, kelp soap",
    set: "tune",
    tags: ["list-one-request"],
    action: "captures",
  }),
  single({
    id: "list-supplied-layout",
    message:
      "Lay this out as three columns on the Stage: Monday soup, Tuesday tacos, Wednesday leftovers",
    set: "tune",
    tags: ["list-one-request"],
    action: "designer_brief",
  }),
  single({
    id: "list-numbered-compare",
    message: "Which of these is best for an outdoor bench?\n1. oak\n2. ash\n3. maple",
    set: "holdout",
    tags: ["list-one-request", "newline"],
    action: "respond",
  }),

  // "and" inside a title is not a join.
  single({
    id: "title-and-capture",
    message: "save the idea Salt and Pepper Skies",
    set: "tune",
    tags: ["title-and"],
    action: "captures",
    captureText: "Salt and Pepper Skies",
  }),
  multi({
    id: "title-and-clear-search",
    message: "Clear the canvas and search the web for reviews of the board game Fox and Lantern",
    set: "holdout",
    tags: ["independent", "title-and", "destructive"],
    requests: [
      { text: "Clear the canvas", action: "clear_pieces" },
      {
        text: "search the web for reviews of the board game Fox and Lantern",
        action: "web_search",
      },
    ],
  }),

  // Active workers. A correction has no action of its own; respond is the closest label.
  multi({
    id: "correction-plus-capture",
    message: "actually make the camping menu vegetarian, and also save the idea enamel mug rack",
    set: "tune",
    tags: ["correction", "debatable"],
    requests: [
      { text: "actually make the camping menu vegetarian", action: "respond" },
      {
        text: "save the idea enamel mug rack",
        action: "captures",
        captureText: "enamel mug rack",
      },
    ],
    activeWorkers: [MENU_WORKER],
    correctionTarget: MENU_WORKER.turnId,
  }),
  single({
    id: "correction-only",
    message: "No, compare cargo bikes instead of folding bikes",
    set: "holdout",
    tags: ["correction", "debatable"],
    action: "respond",
    activeWorkers: [MENU_WORKER, BIKE_WORKER],
    correctionTarget: BIKE_WORKER.turnId,
  }),
  single({
    id: "worker-unrelated-question",
    message: "how long does maple syrup keep once it's open?",
    set: "tune",
    tags: ["correction"],
    action: "respond",
    activeWorkers: [MENU_WORKER],
  }),

  // Long pasted text.
  single({
    id: "long-notes-summary",
    message: WORKSHOP_NOTES,
    set: "tune",
    tags: ["long", "list-one-request"],
    action: "respond",
  }),
  multi({
    id: "long-layout-plus-recall",
    message: `${TRELLIS_LAYOUT}\n\nAlso, refresh Recall with memories about climbing beans.`,
    set: "holdout",
    tags: ["independent", "long"],
    requests: [
      { text: TRELLIS_LAYOUT, action: "designer_brief" },
      { text: "refresh Recall with memories about climbing beans", action: "recall" },
    ],
  }),

  // Typos and missing punctuation.
  multi({
    id: "typos-search-overview",
    message: "serch the web for cheep rain barels then pull up the overveiw",
    set: "tune",
    tags: ["independent", "messy"],
    requests: [
      { text: "serch the web for cheep rain barels", action: "web_search" },
      { text: "pull up the overveiw", action: "view_switch" },
    ],
  }),
  multi({
    id: "run-on-question-capture",
    message: "whats a good name for a snail cafe also save the idea glow in the dark chalk",
    set: "holdout",
    tags: ["independent", "messy"],
    requests: [
      { text: "whats a good name for a snail cafe", action: "respond" },
      {
        text: "save the idea glow in the dark chalk",
        action: "captures",
        captureText: "glow in the dark chalk",
      },
    ],
  }),

  // Newline and numbered lists of separate requests.
  multi({
    id: "newline-three",
    message: "save the idea cork globe\nclear the board\nshow all pieces",
    set: "tune",
    tags: ["independent", "newline", "destructive"],
    requests: [
      { text: "save the idea cork globe", action: "captures", captureText: "cork globe" },
      { text: "clear the board", action: "clear_pieces" },
      { text: "show all pieces", action: "view_switch" },
    ],
  }),
  multi({
    id: "numbered-three",
    message:
      "1. Refresh Recall with memories about beekeeping\n2. Search the web for beginner hive kits\n3. Start a background specialist on a spring hive schedule",
    set: "holdout",
    tags: ["independent", "newline"],
    requests: [
      { text: "Refresh Recall with memories about beekeeping", action: "recall" },
      { text: "Search the web for beginner hive kits", action: "web_search" },
      { text: "Start a background specialist on a spring hive schedule", action: "specialists" },
    ],
  }),

  // Compound messages one Respond call can already finish with its own tools.
  multi({
    id: "respond-question-memory",
    message: "How do tides work, and what do you remember about my sailing plans?",
    set: "tune",
    // Respond can answer both in one reply, so splitting is not clearly better here.
    tags: ["independent", "respond-compound", "debatable"],
    requests: [
      { text: "How do tides work", action: "respond" },
      { text: "what do you remember about my sailing plans?", action: "memory_search" },
    ],
  }),
  single({
    id: "respond-ticket-track",
    message: "Look up ticket DEMO-12 and start tracking it",
    set: "tune",
    tags: ["dependent", "respond-compound"],
    action: "respond",
  }),
  single({
    id: "respond-knots-stage",
    message:
      "What are the main knots used in climbing, and can you put them on the Stage with a one-line use for each?",
    set: "holdout",
    tags: ["dependent", "respond-compound"],
    action: "respond",
  }),
];
