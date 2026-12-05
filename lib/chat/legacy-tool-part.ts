import type { UIMessage } from "ai";

type ToolInvocationPartLike = {
  type: "tool-invocation";
  toolInvocationId: string;
  toolName: string;
  state: "partial-call" | "call" | "result" | "output-error";
  args?: unknown;
  result?: unknown;
  errorText?: string;
};

/** Runtime parts may include legacy tool-invocation entries outside the SDK's UIMessage union. */
export function getLegacyToolInvocationPart(
  part: UIMessage["parts"][number] | ToolInvocationPartLike
): ToolInvocationPartLike | null {
  if (part.type !== "tool-invocation") return null;
  if (!("toolInvocationId" in part) || typeof part.toolInvocationId !== "string") return null;

  return part;
}
