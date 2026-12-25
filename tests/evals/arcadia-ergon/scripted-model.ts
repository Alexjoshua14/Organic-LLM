import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import {
  DISSECTION_QUERY,
  DISSECTION_TITLE,
  readIssue,
  readIssueList,
  readIssueSummary,
  ROUTING_TITLE,
} from "./ergon-instance";

export const FIRST_QUESTION = "Find the Arcadia issues for Auto Routing and Message Dissection";
export const FOLLOW_UP = "Check Ergon for updates around these please";

export const callIds = {
  broadSearch: "first-broad-search",
  routingDetail: "first-routing-detail",
  unresolvedSearch: "first-unresolved-search",
  routingUpdate: "follow-routing-update",
  dissectionSearch: "follow-dissection-search",
  dissectionDetail: "follow-dissection-detail",
};

export const priorIds = new Set([
  callIds.broadSearch,
  callIds.routingDetail,
  callIds.unresolvedSearch,
]);

export function toolResults(prompt: LanguageModelV4Prompt) {
  return prompt.flatMap((message) =>
    message.role === "tool" ? message.content.filter((part) => part.type === "tool-result") : []
  );
}

function jsonResult(prompt: LanguageModelV4Prompt, id: string) {
  const output = toolResults(prompt).find((result) => result.toolCallId === id)?.output;
  if (output === undefined) return undefined;
  if (output.type !== "json") throw new Error(`Expected JSON for ${id}, got ${output.type}`);

  return output.value;
}

function toolCall(toolCallId: string, toolName: string, input: Record<string, string>) {
  return { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) } as const;
}

function findIssue(value: unknown, title: string) {
  const match = readIssueList(value).find((issue) => issue.title === title);
  if (!match) throw new Error(`Search did not return ${title}`);

  return match;
}

function firstAction(prompt: LanguageModelV4Prompt) {
  const broad = jsonResult(prompt, callIds.broadSearch);
  if (!broad) return toolCall(callIds.broadSearch, "ergon_list_issues", { query: "Arcadia" });
  const route = jsonResult(prompt, callIds.routingDetail);
  if (!route) {
    return toolCall(callIds.routingDetail, "ergon_get_issue", {
      id: findIssue(broad, ROUTING_TITLE).id,
    });
  }
  const unresolved = jsonResult(prompt, callIds.unresolvedSearch);
  if (!unresolved) {
    return toolCall(callIds.unresolvedSearch, "ergon_list_issues", { query: DISSECTION_QUERY });
  }
  if (readIssueList(unresolved).some((issue) => issue.title === DISSECTION_TITLE)) {
    throw new Error("The fixture revealed Message Dissection before the follow-up");
  }

  const found = readIssueSummary(route);
  return `Found [${found.id}](${found.url}) for ${found.title}. Message Dissection is still unresolved.`;
}

function followUpAction(prompt: LanguageModelV4Prompt) {
  const previousRoute = readIssueSummary(jsonResult(prompt, callIds.routingDetail));
  const previousSearch = prompt
    .flatMap((message) =>
      message.role === "assistant"
        ? message.content.filter((part) => part.type === "tool-call")
        : []
    )
    .find((part) => part.toolCallId === callIds.unresolvedSearch);
  const input = previousSearch?.input as { query?: string } | undefined;
  if (typeof input?.query !== "string") throw new Error("Missing saved unresolved search query");
  const routing = jsonResult(prompt, callIds.routingUpdate);
  if (!routing) return toolCall(callIds.routingUpdate, "ergon_get_issue", { id: previousRoute.id });
  const search = jsonResult(prompt, callIds.dissectionSearch);
  if (!search)
    return toolCall(callIds.dissectionSearch, "ergon_list_issues", { query: input.query });
  const dissection = jsonResult(prompt, callIds.dissectionDetail);
  if (!dissection) {
    return toolCall(callIds.dissectionDetail, "ergon_get_issue", {
      id: findIssue(search, DISSECTION_TITLE).id,
    });
  }

  const updated = readIssue(routing);
  const added = readIssue(dissection);
  return [updated, added]
    .map(
      (issue) =>
        `[${issue.id}](${issue.url}) ${issue.title} is ${issue.status}. ${issue.description}`
    )
    .join("\n");
}

export function measureJson(value: unknown) {
  const text = JSON.stringify(value);
  return { bytes: Buffer.byteLength(text), estimatedTokens: estimateTokenCountSync(text) };
}

export function createReplayModel(countMcpRequests: () => number) {
  const steps: Array<{
    request: Omit<LanguageModelV4CallOptions, "abortSignal">;
    estimatedOutputTokens: number;
    mcpRequestsBeforeStep: number;
  }> = [];
  const model = new MockLanguageModelV4({
    modelId: "arcadia-ergon-replay-script",
    async doStream({ abortSignal: _abortSignal, ...request }) {
      const userText = request.prompt
        .filter((message) => message.role === "user")
        .flatMap((message) => message.content)
        .filter((part) => part.type === "text")
        .map((part) => part.text);
      const action = userText.includes(FOLLOW_UP)
        ? followUpAction(request.prompt)
        : firstAction(request.prompt);
      const isText = typeof action === "string";
      steps.push({
        request,
        estimatedOutputTokens: isText
          ? estimateTokenCountSync(action)
          : measureJson(action).estimatedTokens,
        mcpRequestsBeforeStep: countMcpRequests(),
      });
      const chunks: LanguageModelV4StreamPart[] = isText
        ? [
            { type: "text-start", id: "answer" },
            { type: "text-delta", id: "answer", delta: action },
            { type: "text-end", id: "answer" },
          ]
        : [action];

      return {
        stream: simulateReadableStream<LanguageModelV4StreamPart>({
          initialDelayInMs: null,
          chunkDelayInMs: null,
          chunks: [
            { type: "stream-start", warnings: [] },
            ...chunks,
            {
              type: "finish",
              finishReason: { unified: isText ? "stop" : "tool-calls", raw: undefined },
              usage: {
                inputTokens: {
                  total: undefined,
                  noCache: undefined,
                  cacheRead: undefined,
                  cacheWrite: undefined,
                },
                outputTokens: { total: undefined, text: undefined, reasoning: undefined },
              },
            },
          ],
        }),
      };
    },
  });

  return { model, steps };
}
