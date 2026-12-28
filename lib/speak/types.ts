import type { SpeakModalities } from "@/lib/schemas/speak-modalities";
import type { StageView } from "@/lib/stage/view-schema";

export type SpeakBudgetSnapshot = {
  monthlyCostCapUsd: number;
  monthlyCostUsedUsd: number;
  monthlyCostRemainingUsd: number;
  dailyMinutesCap: number;
  dailyMinutesRemaining: number;
  sessionMaxMinutes: number;
  concurrentSessions: number;
  activeSessions: number;
};

export type SpeakToolClientEffect =
  | { type: "jev_stage_changed" }
  | { type: "stage_view"; command: { id: string; target: StageView } }
  | { type: "display_text"; text: string }
  | { type: "copyable_text"; instanceId: string; text: string; title?: string; language?: string }
  | { type: "gen_ui"; block: unknown; instanceId: string }
  | { type: "refresh_component"; instanceId: string }
  | {
      type: "upsert_ui_state";
      surfaceId: string;
      items: Array<{ id: string; data: Record<string, unknown> }>;
    }
  | { type: "web_preview"; url: string; title?: string };

export type SpeakRealtimeSessionPublic = {
  sessionId: string;
  model: string;
  threadId: string | null;
  modalities: SpeakModalities;
  /** Whether `search_memories` and transcript ingest were enabled at mint. */
  memoryEnabled?: boolean;
  minutesUsed: number;
  costUsd: number;
  status: "active" | "closed";
};
