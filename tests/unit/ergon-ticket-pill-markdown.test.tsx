import { afterEach, expect, test } from "bun:test";
import { cleanup } from "@testing-library/react";

import { ChatMessageMarkdown } from "@/components/chat/chat-message-markdown";
import { render } from "../helpers/render";

afterEach(cleanup);

test("turns ticket mentions into pills in prose and bold, including several ids", () => {
  const view = render(
    <ChatMessageMarkdown
      id="msg"
      content={"Check **COA-902** with COA-914 before closing."}
    />
  );

  expect(view.getByRole("button", { name: "Open Ergon ticket COA-902" })).toBeTruthy();
  expect(view.getByRole("button", { name: "Open Ergon ticket COA-914" })).toBeTruthy();
});

test("skips ticket-looking text inside code and links", () => {
  const view = render(
    <ChatMessageMarkdown
      id="msg"
      content={"Use `COA-111` and [COA-222](https://example.com/COA-222) only."}
    />
  );

  expect(view.queryByRole("button", { name: /Open Ergon ticket COA-111/ })).toBeNull();
  expect(view.queryByRole("button", { name: /Open Ergon ticket COA-222/ })).toBeNull();
  expect(view.getByText("COA-111")).toBeTruthy();
  expect(view.getByRole("link", { name: "COA-222" })).toBeTruthy();
});
