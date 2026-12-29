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
    "0. Zero\n1. One",
    "4) Fourth\n\n5) Fifth",
    "+ One\r\n+ 日本語",
    "- First\n- Second\n\n- Third",
    "Intro\n\n* Summer rain\n\n* A rainbow\n\nThe end.",
    "- Plain\n  - Nested\n- Back",
    "- First\n  continued\n- Second",
    "- Brief\n\n  Another paragraph\n- Next",
    "- [ ] Draft\n- [x] Check",
    "- Title\n- # Heading",
    "- Normal\n- **Rich** with a [link](https://example.org)",
    "- Address\n- www.example.com",
    "- Escaped &amp;\n- ~~Change~~",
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

  test("a collapsed list stays complete and mounted while later blocks expand", () => {
    const list = Array.from({ length: 28 }, (_, index) => `- Measurement ${index + 1}`).join(
      "\n\n"
    );
    const content = list + "\n\nNext paragraph";
    const view = render(<ChatMessageMarkdown id="prompt" content={content} maxBlocks={1} />);
    const lastItem = view.getByText("Measurement 28");

    expect(view.getAllByRole("listitem")).toHaveLength(28);
    expect(view.queryByText("Next paragraph")).toBeNull();
    view.rerender(<ChatMessageMarkdown id="prompt" content={content} />);
    expect(view.getByText("Measurement 28")).toBe(lastItem);
    expect(view.getByText("Next paragraph")).toBeTruthy();
  });

  test("plain lists keep ticket pills and can gain rich content as the reply streams", () => {
    const view = render(<ChatMessageMarkdown id="reply" content={"- See COA-123\n\n- Next"} />);

    expect(
      view.getByRole("button", { name: "Open Ergon ticket COA-123" }).closest("li p")
    ).toBeTruthy();
    view.rerender(<ChatMessageMarkdown id="reply" content={"- See COA-123\n\n- Next **step**"} />);
    expect(view.getByRole("button", { name: "Open Ergon ticket COA-123" })).toBeTruthy();
    expect(view.container.querySelector("li strong")?.textContent).toBe("step");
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
