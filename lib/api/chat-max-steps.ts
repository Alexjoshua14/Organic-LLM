import type { ChatExperience } from "@/lib/chat/chat-experience";

/** Maximum model steps for main-chat turns with tools. */
export const MAX_TOOL_STEPS = 16;
export const ARCADIA_MAX_TOOL_STEPS = 32;

export type ComputeMainChatMaxStepsParams = {
  experience: ChatExperience | undefined;
  hasTools: boolean;
};

export function computeMainChatMaxSteps(params: ComputeMainChatMaxStepsParams): number {
  const { experience, hasTools } = params;

  if (!hasTools || experience === "strata_hub") return 8;

  return experience === "arcadia" ? ARCADIA_MAX_TOOL_STEPS : MAX_TOOL_STEPS;
}
