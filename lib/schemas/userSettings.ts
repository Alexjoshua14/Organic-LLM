import { z } from "zod";

import {
  BackgroundActivityModeSchema,
  DEFAULT_BACKGROUND_ACTIVITY_MODE,
} from "@/lib/background-activity";
import { ContextEffortLevelSchema, DEFAULT_CONTEXT_EFFORT } from "@/lib/memory/context-effort";
import {
  defaultUserConnectorsProfile,
  UserConnectorsProfileSchema,
} from "@/lib/schemas/user-connectors";
import { StoredSubmitBindingSchema } from "@/lib/core-input/submit-binding";

/**
 * Client-side user settings schema.
 * Persisted to localStorage always (quick cache); Supabase grabbers can sync when configured.
 */
export const UserSettingsSchema = z.object({
  fontId: z.string().default("satoshi"),
  /** Prefer the inexpensive activity-mark renderer over per-dot spring physics. */
  lightweightMode: z.boolean().default(false),
  /** When true, TTS plays the whole message; when false, only the first section (paragraph). Dev-only setting under Advanced. */
  ttsWholeMessage: z.boolean().default(true),
  /** When true, no chat data is retained (zero data retention). */
  zeroDataRetention: z.boolean().default(false),
  /** When true, show threads from all features in the main sidebar list. */
  coalescenceMode: z.boolean().default(false),
  /**
   * When true, Arcadia opens new threads in multiagent (and applies once on threads that have
   * never been toggled in this browser). Off keeps ordinary Arcadia chat until the user opens
   * Multiagent for that thread.
   */
  arcadiaMultiagentDefault: z.boolean().default(true),
  /** Experimental: Arcadia composer can show a markdown preview toggle. */
  experimentalArcadiaMarkdownPreview: z.boolean().default(false),
  /**
   * Fallback: Arcadia uses the classic CoreInput layout instead of CoreInput Next (its default
   * since COA-934). Every other surface keeps the classic layout regardless.
   */
  classicArcadiaComposer: z.boolean().default(false),
  /** Beta: Arcadia composer shows a context-effort slider (Instant / Quick / Heavy). */
  experimentalContextEffort: z.boolean().default(false),
  /**
   * Experimental: per-thread tuning in Arcadia. An edit icon beside Auto opens the intent panel
   * (describe your line of thought; Auto pins a core model for it), and `/persona` refines how
   * the thread's model responds.
   */
  experimentalThreadTuning: z.boolean().default(false),
  /**
   * Experimental / Coalescence: thread titles use the knowledge-capsule grammar pipeline
   * (action ≤2 / subject ≤2 / additional ≤2 / combined ≤5 words) instead of legacy short titles.
   */
  experimentalKnowledgeCapsuleTitles: z.boolean().default(false),
  /** Last chosen Arcadia context-effort tier (used when the beta control is on). */
  contextEffortLevel: ContextEffortLevelSchema.default(DEFAULT_CONTEXT_EFFORT),
  /** Ergon page: animated liquid chrome background. */
  ergonLiquidChrome: z.boolean().default(true),
  /**
   * When a spend-guard usage limit pauses a send, automatically retry that same unchanged
   * turn after resumeAt. Off (default) waits for Try now.
   */
  autoResumeSpendLimits: z.boolean().default(false),
  /** Settings → AI: cadence of in-view background probes (Arcadia subagent heartbeat). */
  backgroundActivity: BackgroundActivityModeSchema.default(DEFAULT_BACKGROUND_ACTIVITY_MODE),
  /** Settings → Connectors: private profile connectors & personal dossier. */
  connectors: UserConnectorsProfileSchema.default(defaultUserConnectorsProfile),
  /**
   * Settings → Chats: the key that sends a message from Arcadia's composer. Unset means the
   * surface's default (Shift+Enter). An invalid or unsafe value reads as unset, so it can never
   * reset the other settings.
   */
  submitBinding: StoredSubmitBindingSchema.optional().catch(undefined),
});

export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const defaultUserSettings = (): UserSettings => ({
  fontId: "satoshi",
  lightweightMode: false,
  ttsWholeMessage: true,
  zeroDataRetention: false,
  coalescenceMode: false,
  arcadiaMultiagentDefault: true,
  experimentalArcadiaMarkdownPreview: false,
  classicArcadiaComposer: false,
  experimentalContextEffort: false,
  experimentalThreadTuning: false,
  experimentalKnowledgeCapsuleTitles: false,
  autoResumeSpendLimits: false,
  contextEffortLevel: DEFAULT_CONTEXT_EFFORT,
  ergonLiquidChrome: true,
  backgroundActivity: DEFAULT_BACKGROUND_ACTIVITY_MODE,
  connectors: defaultUserConnectorsProfile(),
  submitBinding: undefined,
});
