import { afterEach, describe, expect, test } from "bun:test";
import { cleanup } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { render } from "../helpers/render";

import { ChatMessageMarkdown } from "@/components/chat/chat-message-markdown";

afterEach(cleanup);

describe("chat prose rendering", () => {
  test.each([
    "Hello, reader!\n\nNext paragraph.\n\n",
    "# A heading\n\n## Café\n\n### 日本語\n\n#### A fourth heading",
    "Words — including punctuation (and apostrophes).",
    "A soft\nline break and a hard  \nline break.",
    "An **important** detail and ~~a correction~~.",
    "Plain &amp; escaped \\*asterisks\\*.",
    "A heading\n--------",
    "A paragraph\r\n\r\n> A quote\r\n>\r\n> Another **line**.\r\n",
    "1. First\n2. Second",
    "An <em>HTML</em> tag stays literal.",
    "## A heading ##\n\nA paragraph.\n\n---",
    "Heading | Another\n--- | ---\nCell | Value",
  ])("preserves GFM output for %s", (content) => {
    const view = render(
      <>
        <div data-testid="chat">
          <ChatMessageMarkdown id="reply" content={content} />
        </div>
        <div data-testid="gfm">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
        </div>
      </>
    );
    const blocks = (id: string) =>
      Array.from(view.getByTestId(id).children, (child) => child.outerHTML);

    expect(blocks("chat")).toEqual(blocks("gfm"));
  });

  test("retains inline tickets and switches back to rich syntax as the reply streams", () => {
    const view = render(<ChatMessageMarkdown id="reply" content={"## See COA-123\n\nVisit www"} />);

    expect(view.getByRole("button", { name: "Open Ergon ticket COA-123" })).toBeTruthy();
    expect(view.queryByRole("link")).toBeNull();
    view.rerender(
      <ChatMessageMarkdown
        id="reply"
        content={"## See COA-123\n\nVisit www.example.com\n\n**Now**"}
      />
    );
    expect(view.getByRole("link").getAttribute("href")).toBe("http://www.example.com");
    expect(view.container.querySelector("strong")?.textContent).toBe("Now");
    expect(view.getByRole("button", { name: "Open Ergon ticket COA-123" })).toBeTruthy();
  });
});
