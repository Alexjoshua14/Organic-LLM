import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

import { AssistantMessageActions } from "@/components/chat/assistant-message-actions";
import * as speech from "@/hooks/use-assistant-tts-action";

describe("AssistantMessageActions progressive disclosure (COA-907)", () => {
  let restoreSpeech: () => void;

  beforeEach(() => {
    const stub = spyOn(speech, "useAssistantTtsAction").mockImplementation((text) => ({
      handleSpeak: () => {},
      isProcessingThisClip: false,
      isThisClip: false,
      showOverlay: false,
      showTapNativePlayHint: false,
      status: "ready" as const,
      textToPlay: text,
    }));
    restoreSpeech = () => stub.mockRestore();
  });

  afterEach(() => {
    cleanup();
    restoreSpeech();
  });

  test("records tier-1 read-aloud and tier-2 pin/copy metadata", () => {
    const view = render(
      <div className="group/ai-message">
        <AssistantMessageActions showPinAndCopy text="Synthetic reply for disclosure." />
      </div>
    );
    const row = view.container.querySelector("[data-message-actions]");

    expect(row).toBeTruthy();
    expect(row?.getAttribute("data-message-actions-tier1")).toBe("read-aloud");
    expect(row?.getAttribute("data-message-actions-tier2")).toContain("pin");
    expect(row?.getAttribute("data-message-actions-tier2")).toContain("copy");
    expect(row?.className).toContain("h-8");
  });

  test("keeps reserved h-8 height with tier-2 present (no layout shift class collapse)", () => {
    const view = render(
      <AssistantMessageActions showPinAndCopy text="Height reserved" onDissect={() => undefined} />
    );
    const row = view.container.querySelector("[data-message-actions]");
    const tier2 = view.container.querySelectorAll("[data-message-action-tier='2']");

    expect(row?.className).toMatch(/\bh-8\b/);
    expect(tier2.length).toBeGreaterThan(0);
    for (const node of tier2) {
      expect(node.className).toContain("opacity-100");
      expect(node.className).toContain("group-hover/ai-message:opacity-100");
    }
  });

  test("tier-1 read aloud stays outside the quiet reveal wrapper", () => {
    const view = render(<AssistantMessageActions showPinAndCopy text="Tier split" />);
    const tier1 = view.container.querySelector("[data-message-action-tier='1']");
    const tier2 = view.container.querySelector("[data-message-action-tier='2']");

    expect(tier1).toBeTruthy();
    expect(tier2).toBeTruthy();
    expect(tier1?.className).not.toContain("group-hover/ai-message:opacity-100");
    expect(tier2?.className).toContain("group-hover/ai-message:opacity-100");
  });
});
