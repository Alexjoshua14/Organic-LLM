import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";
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
