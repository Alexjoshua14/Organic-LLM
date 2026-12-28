import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

const clerk = { ...(await import("@clerk/nextjs")) };

mock.module("@clerk/nextjs", () => ({ ...clerk, useAuth: () => ({ userId: "user_test" }) }));

const { ChatMessageMarkdown } = await import("@/components/chat/chat-message-markdown");
const { AnswerCard } = await import("@/components/chat/gen-ui/blocks/AnswerCard");
const { GenUIMarkdown } = await import("@/components/chat/gen-ui/GenUIMarkdown");
const { parseErgonIssueUrl } = await import("@/lib/chat/ergon-ticket-id");

const ERGON = "https://ergon.coalescencelabs.app/issue";
const PULL = "https://github.com/Alexjoshua14/Organic-LLM/pull/226";
const pillName = (id: string) => ({ name: `Open Ergon ticket ${id}` });
const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

describe("parseErgonIssueUrl", () => {
  test.each([
    [`${ERGON}/COA-539`, "COA-539"],
    [`${ERGON}/coa-539/?from=chat#comments`, "COA-539"],
    ["/issue/COA-997", "COA-997"],
  ])("reads %s", (url, id) => {
    expect(parseErgonIssueUrl(url)).toBe(id);
  });

  test.each([
    PULL,
    "https://example.com/issue/COA-539",
    "https://ergon.coalescencelabs.app.example.com/issue/COA-539",
    "https://ergon.coalescencelabs.app/project/COA-539",
    `${ERGON}/COA-539/history`,
    "javascript:alert(1)",
    "#COA-539",
    undefined,
  ])("ignores %s", (url) => {
    expect(parseErgonIssueUrl(url)).toBeNull();
  });
});

describe("Ergon links in response text", () => {
  test("become pills, keep the words around the id, and leave other links alone", () => {
    const view = render(
      <ChatMessageMarkdown
        content={[
          `Sources: [COA-539](${ERGON}/COA-539), [**COA-471**](${ERGON}/COA-471),`,
          `[COA-997: Report glitches](${ERGON}/COA-997), [the jitter fix](${ERGON}/COA-998),`,
          `${ERGON}/COA-1003 and [PR #226](${PULL}).`,
        ].join(" ")}
        id="msg"
      />
    );

    for (const id of ["COA-539", "COA-471", "COA-997", "COA-998", "COA-1003"]) {
      expect(view.getAllByRole("button", pillName(id))).toHaveLength(1);
    }
    expect(view.container.textContent).toContain("COA-997: Report glitches");
    expect(view.container.textContent).toContain("the jitter fix COA-998");

    const links = view.getAllByRole("link");

    expect(links.map((link) => link.getAttribute("href"))).toEqual([PULL]);
  });

  test("opens the issue in the address even when the label names another", async () => {
    const requested: unknown[] = [];

    globalThis.fetch = mock(async (_url: unknown, init?: RequestInit) => {
      requested.push(JSON.parse(String(init?.body)));

      return Response.json({ ok: false, code: "not_found", message: "Not found" });
    }) as unknown as typeof fetch;

    const view = render(<ChatMessageMarkdown content={`[COA-1](${ERGON}/COA-998)`} id="msg" />);

    fireEvent.click(view.getByRole("button", pillName("COA-998")));
    await waitFor(() => expect(requested).toEqual([{ id: "COA-998" }]));
    expect(view.queryByRole("button", pillName("COA-1"))).toBeNull();
  });
});

describe("Ergon links in cards", () => {
  const block = {
    type: "answer_card",
    version: 1,
    tldr: `See [COA-471](${ERGON}/COA-471).`,
    keyPoints: [],
    footer: {
      confidence: "high",
      sources: [
        { label: "COA-539", url: `${ERGON}/COA-539` },
        { label: "PR #226", url: PULL },
      ],
      caveats: [],
    },
  } as unknown as Parameters<typeof AnswerCard>[0]["block"];

  test.each([false, true])("sources use the pill (condensed: %s)", (condensed) => {
    const view = render(<AnswerCard block={block} condensed={condensed} />);

    if (condensed) fireEvent.click(view.getByRole("button", { name: /1? ?sources/ }));

    expect(view.getByRole("button", pillName("COA-539"))).toBeTruthy();
    expect(view.getByRole("button", pillName("COA-471"))).toBeTruthy();
    expect(view.getByRole("link", { name: "PR #226" }).getAttribute("href")).toBe(PULL);
    expect(view.getAllByRole("link")).toHaveLength(1);
  });

  test("other card links keep opening in a new tab", () => {
    const view = render(<GenUIMarkdown inline>{`[PR #226](${PULL})`}</GenUIMarkdown>);

    expect(view.getByRole("link", { name: "PR #226" }).getAttribute("target")).toBe("_blank");
  });
});
