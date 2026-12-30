import type { UIMessage } from "ai";

import { arcadiaMessages } from "./arcadia-sample";

/** Counts are persisted messages, including any unanswered prompt. */
export const LOAD_THREADS = {
  standard: { count: 222, label: "222 messages" },
  empty: { count: 0, label: "Empty thread" },
  prompt: { count: 1, label: "1 unanswered prompt" },
  pair: { count: 2, label: "2 messages, short exchange" },
  report: { count: 4, label: "4 messages, long formatted answer" },
  nine: { count: 9, label: "9 messages, last prompt unanswered" },
  ten: { count: 10, label: "10 messages, exactly one page" },
  eleven: { count: 11, label: "11 messages, split turn" },
  tools: { count: 13, label: "13 messages, saved tool results" },
  short: { count: 50, label: "50 messages, short prompts" },
  long: { count: 50, label: "50 messages, long prompts" },
  mixed: { count: 50, label: "50 messages, mixed prompts" },
  followups: { count: 18, label: "18 messages, consecutive prompts and code" },
  large: { count: 1_400, label: "1,400 messages, varied lengths" },
  paste: { count: 222, label: "222 messages, large paste and rich reply" },
} as const;

export type LoadThread = keyof typeof LOAD_THREADS;
export const THREAD_IDS = Object.keys(LOAD_THREADS) as LoadThread[];

const questions = [
  "What causes the second arc?",
  "Why is it dimmer?",
  "And the colors?",
  "Does the angle matter?",
  "What changes at sunset?",
];

function longPrompt(turn: number) {
  const observation =
    "We watched from the east bank after a shower. The lower band was bright against the clouds, " +
    "but we could barely see the upper band. From the other side of the bridge the colors shifted.";
  const notes = Array.from(
    { length: 12 + (turn % 5) * 4 },
    (_, i) => `Stop ${i + 1}. ${observation}`
  );

  // Include both a long paragraph and a document with many distinct Markdown blocks.
  return [
    `Compare the field notes for day ${turn + 1}.`,
    turn % 2 ? notes.join(" ") : notes.map((note) => `- ${note}`).join("\n\n"),
    "Which observations can we explain from the position of the sun?",
  ].join("\n\n");
}

function prompt(turn: number, thread: LoadThread) {
  const short = questions[turn % questions.length]!;

  if (thread === "prompt") return questions[0];
  if (thread === "report") return turn ? "Expand that into a field guide." : questions[0];
  if (thread === "short" || thread === "pair") return short;
  if (thread === "long") return longPrompt(turn);
  // Each five-turn window spans a quick follow-up, a paragraph, a paste and structured text.
  switch (turn % 5) {
    case 0:
      return "Why?";
    case 1:
      return `${short}\n\nCompare our morning and evening photos. We stood beside the river for both, but the sun moved behind us.`;
    case 2:
      return longPrompt(turn);
    case 3:
      return "Can you check this data?\n\n~~~csv\ntime,angle\n08:40,40\n16:00,42\n~~~\n\nUse degrees.";
    default:
      return "虹の色はなぜ逆ですか？ 🌈";
  }
}

function fieldGuide() {
  const section = [
    "Choose an open area with the sun behind you. Compare the brightness of each band and note how the color changes along the curve.",
    "The lower arc forms after **one reflection**. The upper arc needs a second reflection, so a smaller fraction of the light reaches the viewer.",
    "Note the time, direction of the rain and distance to the horizon. Sketch the scene before comparing your measurements.",
  ];
  return Array.from({ length: 18 }, (_, i) =>
    [`## Observation ${i + 1}`, ...section, reply(i)].join("\n\n")
  ).join("\n\n");
}

function reply(turn: number) {
  switch (turn % 5) {
    case 0:
      return "Light reflects twice inside the drop.";
    case 1:
      return "## Where to look\n\n1. Face away from the sun.\n2. Check the horizon.\n\nLook just above the first arc.";
    case 2:
      return "Band | Angle\n--- | ---\nRed | 42°\nViolet | 40°\n\nThese angles are approximate.";
    case 3:
      return "Use the viewer’s position as the origin.\n\n~~~js\nconst angle = Math.atan2(y, x) * 180 / Math.PI;\n~~~\n\nThe result is in degrees.";
    default:
      return "The second reflection reverses the order.\n\n二度目の反射で色の順番が逆になります。";
  }
}

/** Completed activity stays in the saved reply. No tool, model or remote source runs. */
function toolThread() {
  const messages = arcadiaMessages(6);

  messages[5].parts.unshift({
    type: "tool-search_memories",
    toolCallId: "notes",
    state: "output-available",
    input: { query: "field notes" },
    output: {
      success: true,
      query: "field notes",
      count: 1,
      memories: [{ id: "bank", memory: "We watched from the east bank." }],
    },
  });
  messages[11].parts.unshift(
    { type: "text", text: "I’ll compare two field guides." },
    {
      type: "tool-web_search",
      toolCallId: "guides",
      state: "output-available",
      input: { query: "rainbow optics" },
      output: {
        results: [
          {
            title: "Reflection",
            url: "https://example.org/reflection",
            text: "Light reflects inside a drop.",
          },
          {
            title: "Dispersion",
            url: "https://example.org/dispersion",
            text: "Each color leaves at a different angle.",
          },
        ],
      },
    }
  );
  // An internal event occupies a slot on the page without creating a chat bubble.
  messages.splice(6, 0, {
    id: "status",
    role: "system",
    parts: [{ type: "text", text: "Worker heartbeat" }],
  });

  return messages;
}

export function loadThreadMessages(thread: LoadThread): UIMessage[] {
  if (thread === "tools") return toolThread();
  const { count } = LOAD_THREADS[thread];
  const messages = arcadiaMessages(Math.ceil(count / 2), thread === "paste").slice(0, count);

  if (thread === "standard" || thread === "paste") return messages;
  if (thread === "followups") {
    // A clarification can arrive before the model replies. The last page has six prompts.
    return Array.from({ length: count / 3 }, (_, i): UIMessage[] => [
      { id: `request-${i}`, role: "user", parts: [{ type: "text", text: questions[i % 5]! }] },
      {
        id: `detail-${i}`,
        role: "user",
        parts: [{ type: "text", text: `Use field note ${i + 1}. Include the calculation.` }],
      },
      { id: `answer-${i}`, role: "assistant", parts: [{ type: "text", text: reply(3) }] },
    ]).flat();
  }

  return messages.map((message, index) => {
    const turn = Math.floor(index / 2);
    let text = reply(turn);

    if (message.role === "user") text = prompt(turn, thread);
    else if (thread === "report" && index === count - 1) text = fieldGuide();

    return {
      ...message,
      parts: [{ type: "text", text }, ...message.parts.slice(1)],
    };
  });
}
