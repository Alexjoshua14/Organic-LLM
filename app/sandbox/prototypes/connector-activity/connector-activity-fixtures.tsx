"use client";

import type { UIMessage } from "ai";

import { useState } from "react";

import { ChatMessage } from "@/components/chat/chat-message";

const ISSUES = [
  {
    id: "ATLAS-17",
    title: "Map the approaches to the observatory",
    url: "https://example.com/issue/ATLAS-17",
  },
  {
    id: "ATLAS-23",
    title: "Proof the winter star chart",
    url: "https://example.com/issue/ATLAS-23",
  },
];
const SEARCH = {
  type: "tool-ergon_list_issues",
  toolCallId: "search",
  input: { query: "star chart", project: "Atlas" },
} as const;
const LISTED = {
  ...SEARCH,
  toolCallId: "list",
  input: { project: "Atlas" },
  state: "output-available",
  output: { issues: ISSUES },
} as const;
const CREATE = {
  type: "tool-ergon_save_issue",
  toolCallId: "create",
  input: { title: "Record the observatory coordinates", project: "Atlas" },
} as const;
const CREATED = {
  ...CREATE,
  state: "output-available",
  output: {
    id: "ATLAS-31",
    title: CREATE.input.title,
    status: "Todo",
    url: "https://example.com/issue/ATLAS-31",
  },
} as const;
const COMMENT = {
  type: "tool-ergon_save_comment",
  toolCallId: "comment",
  input: { issueId: "ATLAS-23", body: "The proof is ready for the evening review." },
} as const;
const FIXTURES: { title: string; parts: UIMessage["parts"] }[] = [
  { title: "Read in progress", parts: [{ ...SEARCH, state: "input-streaming" }] },
  { title: "Write in progress", parts: [{ ...CREATE, state: "input-available" }] },
  { title: "Read complete", parts: [LISTED] },
  { title: "Write complete", parts: [CREATED] },
  {
    title: "Failed call",
    parts: [
      {
        type: "tool-ergon_save_issue",
        toolCallId: "update",
        state: "output-error",
        input: { id: "ATLAS-17", state: "Done" },
        errorText: "Ergon did not confirm the update.",
      },
    ],
  },
];

export function ConnectorActivityFixtures() {
  const [commentPosted, setCommentPosted] = useState(false);
  const groupedParts: UIMessage["parts"] = [
    LISTED,
    { type: "step-start" },
    CREATED,
    { type: "step-start" },
    commentPosted
      ? {
          ...COMMENT,
          state: "output-available",
          output: { id: "sample-comment", body: COMMENT.input.body },
        }
      : { ...COMMENT, state: "input-available" },
  ];

  return (
    <div className="space-y-stack-xl">
      <h1 className="text-2xl font-semibold text-foreground">Ergon in chat</h1>
      {FIXTURES.map(({ title, parts }) => (
        <section key={title} className="space-y-stack-sm">
          <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
          <ChatMessage
            embedded
            message={{ id: title, role: "assistant", parts }}
            showActions={false}
          />
        </section>
      ))}
      <section className="space-y-stack-sm">
        <h2 className="text-sm font-medium text-muted-foreground">Grouped calls</h2>
        <ChatMessage
          embedded
          message={{ id: "grouped", role: "assistant", parts: groupedParts }}
          showActions={false}
        />
        <button
          className="organic-focus min-h-11 cursor-pointer rounded-md border border-border px-inset-sm text-sm text-muted-foreground hover:text-foreground"
          type="button"
          onClick={() => setCommentPosted(!commentPosted)}
        >
          {commentPosted ? "Replay comment" : "Complete comment"}
        </button>
      </section>
    </div>
  );
}
