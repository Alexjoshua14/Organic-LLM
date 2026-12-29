import type { UIMessage } from "ai";

import { getToolOrDynamicToolName, isToolUIPart } from "ai";

import {
  resolveConnectorActivity,
  type ConnectorActivity,
  type ConnectorCall,
} from "./connector-activity";
import { classifyMessagePart } from "./activity-trail";
import { getLegacyToolInvocationPart } from "./legacy-tool-part";

export type ConnectorActivityEntry = ConnectorActivity & { callId: string };

const LEGACY_STATES = {
  "partial-call": "input-streaming",
  call: "input-available",
  result: "output-available",
  "output-error": "output-error",
} satisfies Record<string, ConnectorCall["state"]>;

function readEntry(
  part: UIMessage["parts"][number],
  streamEnded: boolean
): ConnectorActivityEntry | null {
  const legacy = getLegacyToolInvocationPart(part);

  if (legacy) {
    if (!Object.hasOwn(LEGACY_STATES, legacy.state)) return null;

    const activity = resolveConnectorActivity({
      toolName: legacy.toolName,
      state: LEGACY_STATES[legacy.state],
      input: legacy.args,
      output: legacy.result,
      errorText: legacy.errorText,
      streamEnded,
    });

    return activity && { ...activity, callId: legacy.toolInvocationId };
  }
  if (!isToolUIPart(part)) return null;

  switch (part.state) {
    case "input-streaming":
    case "input-available":
    case "output-available":
    case "output-error": {
      const activity = resolveConnectorActivity({
        ...part,
        toolName: getToolOrDynamicToolName(part),
        streamEnded,
      });

      return activity && { ...activity, callId: part.toolCallId };
    }
    default:
      return null;
  }
}

/**
 * One card per stretch of connector work, anchored at its first call. Thinking and background
 * lookups between calls belong to the same work; answer text or another tool's card ends it.
 */
export function groupConnectorActivity(
  parts: UIMessage["parts"],
  /** False while the reply streams; once it ends, calls without results read as unconfirmed. */
  streamEnded = true
) {
  type Group = [ConnectorActivityEntry, ...ConnectorActivityEntry[]];

  const groupsByStartIndex = new Map<number, Group>();
  const foldedIndices = new Set<number>();
  let current: Group | null = null;

  parts.forEach((part, index) => {
    const entry = readEntry(part, streamEnded);

    if (!entry) {
      if (classifyMessagePart(part) === "breaker") current = null;
    } else if (current?.[0]?.connector.id === entry.connector.id) {
      current.push(entry);
      foldedIndices.add(index);
    } else {
      current = [entry];
      groupsByStartIndex.set(index, current);
    }
  });

  return { groupsByStartIndex, foldedIndices };
}
