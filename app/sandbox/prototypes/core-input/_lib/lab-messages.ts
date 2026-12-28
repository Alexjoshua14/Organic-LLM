export type LabThreadMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

/** Placeholder thread above the composer, long enough to scroll on most stages. */
export const LAB_THREAD: LabThreadMessage[] = [
  {
    id: "lab-user-1",
    role: "user",
    text: "Help me turn memory into a user-facing trust feature, not just a backend capability.",
  },
  {
    id: "lab-assistant-1",
    role: "assistant",
    text: "Treat memory as an inspectable layer: show what was used, let people correct it, and keep retrieval narrow enough that the interface still feels fast and grounded.",
  },
  {
    id: "lab-user-2",
    role: "user",
    text: "What would the composer need to communicate for that to feel true?",
  },
  {
    id: "lab-assistant-2",
    role: "assistant",
    text: "Two things, quietly: whether memory is on for this message, and what it reached for last time. The first belongs in the composer because it changes what you are about to send. The second belongs beside the answer it shaped.",
  },
  {
    id: "lab-user-3",
    role: "user",
    text: "And when someone turns it off halfway through a thread?",
  },
  {
    id: "lab-assistant-3",
    role: "assistant",
    text: "Keep the draft exactly where it is and change only the light around it. Nothing they typed should move, and the next answer should say it worked from this thread alone.",
  },
];
