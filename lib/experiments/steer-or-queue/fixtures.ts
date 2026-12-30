/**
 * Replies "in progress" for the steer-or-queue experiment (COA-924). Synthetic. Jev sees the ask,
 * the reply so far and the new draft in one text, the draft last so the scheduler's word gate and
 * the route's tail trim both act on it.
 */

export type StreamAction = "steer" | "queue";

export const STREAM_FIXTURES = [
  {
    id: "plan",
    label: "Trip plan",
    ask: "Plan a three-day trip to Lisbon in March.",
    reply:
      "Day 1: start in Alfama with the castle in the morning, then walk down to the river for lunch. Day 2: take the train to Sintra early to beat the crowds, and",
  },
  {
    id: "code",
    label: "Refactor",
    ask: "Refactor this fetch helper to retry on 5xx responses.",
    reply:
      "Here's a version with exponential backoff. I've wrapped the call in a loop that retries up to five times, doubling the delay each time, and I'm also converting the callbacks to",
  },
  {
    id: "essay",
    label: "Essay",
    ask: "Write an intro paragraph about why cities should plant more trees.",
    reply:
      "Walk down any street on a hot afternoon and you will feel the difference a single tree makes. Shade cools pavements by several degrees, and",
  },
] as const;

export type StreamFixture = (typeof STREAM_FIXTURES)[number];
export type StreamFixtureId = StreamFixture["id"];

export const DRAFT_MARKER = "\nUser's new draft: ";

export function framedStreamDraft(fixture: StreamFixture, draft: string): string {
  return `User asked: ${fixture.ask}\nAssistant's reply so far: ${fixture.reply}${DRAFT_MARKER}${draft}`;
}
