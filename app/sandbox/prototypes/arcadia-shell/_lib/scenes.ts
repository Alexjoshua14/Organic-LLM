import type { AgentDotState } from "@/components/agents/organic-activity-mark";

export const layouts = [
  {
    id: "presence",
    name: "Presence",
    detail: "Keep the conversation in front. Open the team when you need it.",
  },
  {
    id: "roster",
    name: "Roster",
    detail: "Move between people and their work without leaving your draft.",
  },
  {
    id: "briefing",
    name: "Briefing",
    detail: "See decisions and progress before diving into a thread.",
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

export const team = [
  {
    id: "lead",
    name: "Orchestrator",
    role: "Connect the work",
    working: "Coordinating three agents",
    review: "One choice left",
    message:
      "I split the trip into three parts. We’ll match the recording sites with transit, then build a field guide.",
    result: "The route and recording notes are ready. Pick a sound for the opening of the guide.",
    tone: "",
  },
  {
    id: "research",
    name: "Researcher",
    role: "Find and compare sources",
    working: "Comparing habitats",
    review: "Two sites shortlisted",
    message: "I’m comparing quieter stretches of beach with sheltered wetlands near town.",
    result:
      "The salt marsh has the clearest birdsong at dawn. On the shore, the surf fills the lower frequencies.",
    tone: "[&_.organic-agent-dot-grid]:text-chart-2",
  },
  {
    id: "plan",
    name: "Planner",
    role: "Turn ideas into steps",
    working: "Mapping the walk",
    review: "Walking route ready",
    message: "I’m pairing each recording stop with a walking route from the inn.",
    result:
      "Both sites are on the same loop. Start before sunrise, leave an hour at the first stop and walk back through town.",
    tone: "[&_.organic-agent-dot-grid]:text-chart-3",
  },
  {
    id: "write",
    name: "Writer",
    role: "Shape the final draft",
    working: "Drafting the field guide",
    review: "Waiting for your choice",
    message:
      "I’m preparing a field guide with a place for the time, weather and first sound at each stop.",
    result:
      "I can open with a quiet chorus of birds or the rhythm of the tide. Which one leads the field guide?",
    tone: "[&_.organic-agent-dot-grid]:text-chart-5",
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
