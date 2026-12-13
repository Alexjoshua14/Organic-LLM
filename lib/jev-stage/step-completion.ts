import type { LanguageModel, ModelMessage, PrepareStepResult, ToolSet } from "ai";

import { withRuntimeNotice } from "@/lib/api/chat-step-completion";

import { JEV_STAGE_MODEL_MAX_STEPS } from "./constants";

export const JEV_THREE_STEPS_NOTICE =
  "You have three model steps left, including this one. Prioritize the remaining actions that complete the user's request. Use the evidence you already have and avoid starting work you cannot finish in this turn.";

export const JEV_FINAL_STEP_NOTICE =
  "You have one model step left, including this one. Wrap up the turn now. Use a tool if it can deliver the requested result, update Stage, or hand off the requested work in this step. A completed action can end the turn without a text reply. If the user needs an answer or needs to know what remains undone, say so briefly using the results already available. Do not start a lookup that needs another model step or claim an unconfirmed action succeeded.";

export function prepareJevStageCompletionStep({
  stepNumber,
  messages,
}: {
  stepNumber: number;
  messages: ModelMessage[];
}): PrepareStepResult<ToolSet> {
  const remainingSteps = JEV_STAGE_MODEL_MAX_STEPS - stepNumber;

  if (remainingSteps === 3) {
    return { messages: withRuntimeNotice(messages, JEV_THREE_STEPS_NOTICE) };
  }
  if (remainingSteps === 1) {
    return { messages: withRuntimeNotice(messages, JEV_FINAL_STEP_NOTICE) };
  }

  return {};
}

/** Keep the budget hook's metered model when adding late-step guidance. */
export async function prepareJevStageStep(
  step: { model: LanguageModel; stepNumber: number; messages: ModelMessage[] },
  budget: { prepareStep: (options: { model: LanguageModel }) => Promise<{ model?: LanguageModel }> }
) {
  const metered = await budget.prepareStep(step);

  return { ...prepareJevStageCompletionStep(step), ...metered };
}
