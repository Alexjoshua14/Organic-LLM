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
const foundIssues = (from: number) =>
  Array.from({ length: 10 }, (_, index) => ({ id: `ATLAS-${from + index}` }));
/** One line of work, with thinking between its calls. */
const WORK: UIMessage["parts"] = [
  {
    ...SEARCH,
    toolCallId: "work-search",
    state: "output-available",
    output: { issues: foundIssues(40) },
  },
  { type: "reasoning", text: "Widen the search before choosing a label." },
  {
    ...SEARCH,
    toolCallId: "work-search-again",
    input: { query: "observatory", project: "Atlas" },
    state: "output-available",
    output: { issues: foundIssues(50) },
  },
  {
    type: "tool-ergon_list_issue_labels",
    toolCallId: "work-labels",
    state: "output-available",
    input: {},
    output: { labels: [{ id: "charts" }, { id: "optics" }, { id: "archive" }] },
  },
  { type: "reasoning", text: "Charts fits best." },
  {
    type: "tool-ergon_save_issue",
    toolCallId: "work-update",
    state: "output-available",
    input: { id: "ATLAS-23", labels: ["Charts"] },
    output: { ...ISSUES[1], status: "In Progress" },
  },
  {
    type: "tool-ergon_get_issue",
    toolCallId: "work-read",
    state: "output-available",
    input: { id: "ATLAS-23" },
    output: ISSUES[1],
  },
];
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
  const [workDone, setWorkDone] = useState(1);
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
      <section className="space-y-stack-sm">
        <h2 className="text-sm font-medium text-muted-foreground">One line of work</h2>
        <ChatMessage
          embedded
          message={{ id: "work", role: "assistant", parts: WORK.slice(0, workDone) }}
          showActions={false}
        />
        <button
          className="organic-focus min-h-11 cursor-pointer rounded-md border border-border px-inset-sm text-sm text-muted-foreground hover:text-foreground"
          type="button"
          onClick={() => setWorkDone(workDone === WORK.length ? 1 : workDone + 1)}
        >
          {workDone === WORK.length ? "Start again" : "Next step"}
        </button>
      </section>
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
