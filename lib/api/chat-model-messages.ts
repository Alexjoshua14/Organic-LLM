import type { UIMessage } from "ai";

import { convertToModelMessages, getToolOrDynamicToolName, isToolUIPart } from "ai";

import { withoutAssignmentMemories } from "@/lib/llm/subagents/threads/memory-context";
import { withoutSignedThinking } from "@/lib/llm/signed-thinking";

const UNCONFIRMED_TOOL_RESULT =
  "The previous reply ended before this tool returned a result. Its outcome is unconfirmed.";
const UNCONFIRMED_ERGON_RESULT = `${UNCONFIRMED_TOOL_RESULT} Check Ergon to see whether the change already happened. Ask the user before attempting an unconfirmed write again.`;

/**
 * Pair interrupted tool calls for a new user turn, and drop Claude thinking that can't be replayed,
 * without changing the stored transcript.
 */
export async function convertChatModelMessages(messages: UIMessage[]) {
  const lastUserIndex = messages.findLastIndex(({ role }) => role === "user");

  const modelMessages = await convertToModelMessages(
    messages.map(withoutAssignmentMemories).map((message, index) =>
      message.role !== "assistant" || index >= lastUserIndex
        ? message
        : {
            ...message,
            parts: message.parts.map((part) =>
              isToolUIPart(part) && part.state === "input-available" && !part.providerExecuted
                ? {
                    ...part,
                    state: "output-error" as const,
                    errorText: getToolOrDynamicToolName(part).startsWith("ergon_")
                      ? UNCONFIRMED_ERGON_RESULT
                      : `${UNCONFIRMED_TOOL_RESULT} Check for side effects before retrying and ask the user before repeating a write.`,
                  }
                : part
            ),
          }
    )
  );

  return withoutSignedThinking(modelMessages);
}
