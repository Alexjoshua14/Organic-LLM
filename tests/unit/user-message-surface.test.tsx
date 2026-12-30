import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";
import { fireEvent, render as mount } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";

import { ChatMessage } from "@/components/chat/chat-message";
import { RabbitHoleDrawerTurnPair } from "@/components/rabbit-holes/mobile/RabbitHoleDrawerTurnPair";
import { TTSProvider } from "@/lib/context/tts-context";

const user: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Water the ferns?" }],
};

const render = (ui: React.ReactNode) => renderToStaticMarkup(<TTSProvider>{ui}</TTSProvider>);
const count = (html: string, className: string) => html.split(className).length - 1;

describe("user messages on Lumen", () => {
  test("a user message sits on one lit rim", () => {
    const html = render(<ChatMessage message={user} />);

    expect(count(html, "lumen-rim-backlight--on")).toBe(1);
    expect(count(html, "user-message-surface")).toBe(1);
    expect(html).toContain("Water the ferns?");
  });

  test("the outer box does not clip the glow", () => {
    const outer = render(<ChatMessage message={user} />).match(
      /class="([^"]*user-message-lumen[^"]*)"/
    )?.[1];

    expect(outer).toBeDefined();
    expect(outer).not.toContain("overflow-hidden");
  });

  test("a long message fades out until it is expanded", () => {
    const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n");
    const long: UIMessage = { ...user, parts: [{ type: "text", text }] };
    const view = mount(
      <TTSProvider>
        <ChatMessage message={long} />
      </TTSProvider>
    );
    const faded = () => view.container.querySelector(".user-message-faded");

    expect(faded()).not.toBeNull();
    const toggle = view.getByRole("button", { name: "Show more" });

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(faded()).toBeNull();
    expect(view.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe(
      "true"
    );
    view.unmount();
  });

  test("a collapsed paste mounts only the preview, preserving complete blocks on expansion", () => {
    const text = [
      "## Read [the article](https://example.com)",
      "First paragraph",
      "Second paragraph",
      "Third paragraph",
      "Fourth paragraph",
      "- A list\n- With **both** items",
      ...Array.from({ length: 200 }, (_, i) => `Section ${i}`),
      "See COA-123 at the end.",
    ].join("\n\n");
    const long: UIMessage = { ...user, parts: [{ type: "text", text }] };
    const view = mount(
      <TTSProvider>
        <ChatMessage message={long} />
      </TTSProvider>
    );

    try {
      const link = view.getByRole("link", { name: "the article" });

      expect(link.getAttribute("href")).toBe("https://example.com");
      expect(view.getByText("both").tagName).toBe("STRONG");
      expect(view.queryByText("Section 0")).toBeNull();
      fireEvent.click(view.getByRole("button", { name: "Show more" }));
      expect(view.getByRole("link", { name: "the article" })).toBe(link);
      expect(view.getByText("Section 199")).toBeTruthy();
      expect(view.getByRole("button", { name: "Open Ergon ticket COA-123" })).toBeTruthy();
      fireEvent.click(view.getByRole("button", { name: "Show less" }));
      expect(view.queryByText("Section 199")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  test("an embedded message leaves the surface to its host", () => {
    const html = render(<ChatMessage embedded message={user} />);

    expect(html).toContain("Water the ferns?");
    expect(html).not.toContain("user-message-surface");
  });

  test("the rabbit-hole drawer lights its bubble once", () => {
    const html = render(
      <RabbitHoleDrawerTurnPair
        chatId="chat-1"
        turn={{ user, assistant: undefined as never }}
        turnCount={1}
        turnIndex={0}
        onTurnIndexChange={() => undefined}
      />
    );

    expect(count(html, "lumen-rim-backlight--on")).toBe(1);
  });
});
