import type { UIMessage } from "ai";

import { convertToModelMessages, getToolOrDynamicToolName, isToolUIPart } from "ai";

const UNCONFIRMED_TOOL_RESULT =
  "The previous reply ended before this tool returned a result. Its outcome is unconfirmed.";
const UNCONFIRMED_ERGON_RESULT = `${UNCONFIRMED_TOOL_RESULT} Check Ergon to see whether the change already happened. Ask the user before attempting an unconfirmed write again.`;

/** Pair interrupted tool calls for a new user turn without changing the stored transcript. */
export function convertChatModelMessages(messages: UIMessage[]) {
  const lastUserIndex = messages.findLastIndex(({ role }) => role === "user");

  return convertToModelMessages(
    messages.map((message, index) =>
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
}
