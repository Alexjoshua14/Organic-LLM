import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

mock.module("@/lib/context/tts-context", () => ({
  useTTSContext: () => ({
    speak: () => {},
    play: () => {},
    pause: () => {},
    stop: () => {},
    status: "ready" as const,
    currentText: null as string | null,
    audioRef: { current: null },
    deferPlaybackToUserGesture: false,
  }),
  TTSDockBar: () => null,
}));

mock.module("@/lib/user-settings", () => ({
  USER_SETTINGS_STORAGE_KEY: "organic-llm-user-settings",
  getSettings: () => ({
    fontId: "satoshi",
    ttsWholeMessage: true,
    zeroDataRetention: false,
    coalescenceMode: false,
    experimentalArcadiaMarkdownPreview: false,
    experimentalContextEffort: false,
    experimentalKnowledgeCapsuleTitles: false,
    contextEffortLevel: "quick",
  }),
  setSettings: () => ({}),
}));

mock.module("@/lib/tts/pinned-to-speak", () => ({
  addPinnedFromChat: async () => {},
}));

mock.module("sonner", () => ({
  toast: { success: () => {}, error: () => {} },
}));

mock.module("@heroui/button", () => ({
  Button: ({
    children,
    onPress,
    isDisabled,
    isIconOnly: _isIconOnly,
    variant: _variant,
    size: _size,
    onClick: triggerOnClick,
    ...rest
  }: {
    children: ReactNode;
    onPress?: () => void;
    isDisabled?: boolean;
    isIconOnly?: boolean;
    variant?: string;
    size?: string;
  } & ComponentProps<"button">) => (
    <button
      disabled={isDisabled}
      type="button"
      {...rest}
      onClick={(e) => {
        triggerOnClick?.(e);
        onPress?.();
      }}
    >
      {children}
    </button>
  ),
}));

type AssistantMessageActionsProps = {
  text: string;
  showPinAndCopy: boolean;
  onDissect?: () => void;
};
let AssistantMessageActions: (props: AssistantMessageActionsProps) => ReactNode;

describe("AssistantMessageActions progressive disclosure (COA-907)", () => {
  beforeAll(async () => {
    const mod = await import("@/components/chat/assistant-message-actions");
    AssistantMessageActions = mod.AssistantMessageActions;
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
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
      <AssistantMessageActions
        showPinAndCopy
        text="Height reserved"
        onDissect={() => undefined}
      />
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
