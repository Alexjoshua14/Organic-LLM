import type { FinishReason } from "ai";

const TURN_STOP_COPY = {
  "step-limit": "Arcadia reached its model-step limit before it could finish this reply.",
  "output-limit": "The model reached its output limit before it could finish this reply.",
  "content-filter": "The model stopped this reply. You can rephrase your request in this thread.",
  interrupted: "This reply ended before Organic could finish.",
  "plan-limit": "This reply stopped at your plan’s usage limit.",
} as const;

export type ChatTurnStopReason = keyof typeof TURN_STOP_COPY;

export function readChatTurnStopReason(value: unknown): ChatTurnStopReason | undefined {
  if (typeof value === "string" && Object.hasOwn(TURN_STOP_COPY, value)) {
    return value as ChatTurnStopReason;
  }
}

export function chatTurnStopCopy(reason: ChatTurnStopReason) {
  return TURN_STOP_COPY[reason];
}

export function getChatTurnStopReason({
  finishReason,
  isAborted,
  stoppedForBudget,
  awaitingChoice,
  incompleteToolCalls,
  reachedStepLimit,
  finalStepHadText,
}: {
  finishReason?: FinishReason;
  isAborted: boolean;
  stoppedForBudget: boolean;
  awaitingChoice: boolean;
  incompleteToolCalls: boolean;
  reachedStepLimit: boolean;
  finalStepHadText: boolean;
}): ChatTurnStopReason | undefined {
  if (stoppedForBudget) return "plan-limit";
  if (isAborted) return incompleteToolCalls ? "interrupted" : undefined;
  if (finishReason === "length") return "output-limit";
  if (finishReason === "content-filter") return "content-filter";
  if (reachedStepLimit && !finalStepHadText && !awaitingChoice) return "step-limit";

  if (
    incompleteToolCalls ||
    (finishReason === "tool-calls" && !awaitingChoice) ||
    finishReason === "error" ||
    finishReason === "interrupted" ||
    finishReason === "other" ||
    !finishReason
  ) {
    return "interrupted";
  }
}
