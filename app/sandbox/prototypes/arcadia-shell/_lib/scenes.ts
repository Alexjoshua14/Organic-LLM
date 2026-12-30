import type { AgentDotState } from "@/components/agents/organic-activity-mark";

export const layouts = [
  {
    id: "presence",
    name: "Presence",
    detail: "Talk to one voice. The Orchestrator brings the team’s work into the reply.",
  },
  {
    id: "roster",
    name: "Roster",
    detail: "Work person by person. Everyone has a thread, one tap from your draft.",
  },
  {
    id: "briefing",
    name: "Briefing",
    detail: "Answer what needs you first. Open a finding to ask about it.",
  },
] as const;

export const scenes = [
  { id: "start", name: "Start" },
  { id: "working", name: "Working" },
  { id: "review", name: "Review" },
] as const;

export type Layout = (typeof layouts)[number]["id"];
export type Scene = (typeof scenes)[number]["id"];
export type Choice = "marsh" | "shore";

/**
 * An agent's colour lives in its dots, never in the tile behind them. The important modifier is
 * needed because `.dark .organic-agent-dot-grid` in globals.css is unlayered and would win over a
 * utility. The chart tokens change hue between themes, so each tone pairs the two that match.
 */
export const team = [
  {
    id: "lead",
    name: "Orchestrator",
    short: "Lead",
    role: "Connects the work",
    working: "Coordinating",
    review: "One choice left",
    handoff: "",
    message:
      "I split the trip into three parts. We’ll match the recording sites with transit, then build a field guide.",
    result: "The route and recording notes are ready. Which sound should open the field guide?",
    tone: "",
  },
  {
    id: "research",
    name: "Researcher",
    short: "Researcher",
    role: "Finds and compares sources",
    working: "Comparing habitats",
    review: "Two sites shortlisted",
    handoff: "Find two quiet places to record at dawn, both within walking distance of the inn.",
    message: "I’m comparing quieter stretches of beach with sheltered wetlands near town.",
    result:
      "The salt marsh has the clearest birdsong at dawn. On the shore, the surf fills the lower frequencies.",
    tone: "[&_.organic-agent-dot-grid]:text-chart-2!",
  },
  {
    id: "plan",
    name: "Planner",
    short: "Planner",
    role: "Turns ideas into steps",
    working: "Mapping the walk",
    review: "Walking route ready",
    handoff: "Join the recording stops into a route on foot, with an early start on both days.",
    message: "I’m pairing each recording stop with a walking route from the inn.",
    result:
      "Both sites are on the same loop. Start before sunrise, leave an hour at the first stop and walk back through town.",
    tone: "[&_.organic-agent-dot-grid]:text-chart-3! dark:[&_.organic-agent-dot-grid]:text-chart-1!",
  },
  {
    id: "write",
    name: "Writer",
    short: "Writer",
    role: "Shapes the final draft",
    working: "Drafting the field guide",
    review: "Waiting for your choice",
    handoff: "Draft a field guide they can carry, with room for notes at each stop.",
    message:
      "I’m preparing a field guide with a place for the time, weather and first sound at each stop.",
    result: "I can open with a quiet chorus of birds or the rhythm of the tide. Which one leads?",
    tone: "[&_.organic-agent-dot-grid]:text-chart-5! dark:[&_.organic-agent-dot-grid]:text-chart-3!",
  },
] as const;
export type Member = (typeof team)[number];
export type Recipient = Member["id"];

export const sampleTask =
  "Plan a two-day field recording trip on the Oregon coast. I’ll be on foot and want to capture the first sounds of the day.";

export const choices = [
  {
    id: "marsh",
    title: "Marsh at dawn",
    subject: "Birdsong",
    note: "Open with the first birdsong, then follow the footpath to the shore.",
  },
  {
    id: "shore",
    title: "Morning tide",
    subject: "Waves",
    note: "Open with the tide, then follow the footpath inland to the marsh.",
  },
] as const;

export function readStudy(layout?: unknown, scene?: unknown) {
  return {
    layout: layouts.find((item) => item.id === layout)?.id ?? "presence",
    scene: scenes.find((item) => item.id === scene)?.id ?? "start",
  };
}

export function activity(
  member: Member,
  scene: Scene,
  choice: Choice | null
): { state: AgentDotState; label: string } {
  if (scene === "start") return { state: "idle", label: member.role };
  if (scene === "working") return { state: "working", label: member.working };
  if (choice) {
    if (member.id === "lead") return { state: "complete", label: "Field guide ready" };
    if (member.id === "write") return { state: "complete", label: "Opening added" };
  }

  return {
    state: member.id === "lead" || member.id === "write" ? "waiting" : "complete",
    label: member.review,
  };
}

/** One open question means one marker: it belongs to whoever asked, not to everyone waiting. */
export function needsYou(member: Member, scene: Scene, choice: Choice | null) {
  return scene === "review" && !choice && member.id === "write";
}

/** The whole team in one line, for the layout that keeps them out of the way. */
export function teamSummary(scene: Scene, choice: Choice | null) {
  if (scene === "working") return "Three working";

  return choice ? "All three done" : "Writer needs you";
}
