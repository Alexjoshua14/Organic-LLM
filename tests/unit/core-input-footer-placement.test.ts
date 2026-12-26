import { describe, expect, test } from "bun:test";

import {
  type FooterSurface,
  hasOverflowItems,
  resolveFooterPlacement,
} from "@/components/chat/core-input/footer/footer-placement";

/** Main chat at desktop width with every optional control available. */
const FULL: FooterSurface = {
  condensed: false,
  compact: false,
  personaEnabled: true,
  hideWebMemorySpeechToggles: false,
  hasSpeechFriendly: true,
  hasMarkdownPreview: true,
  previewingMarkdown: false,
  hasSteer: true,
  showContextEffort: true,
};

describe("CoreInput footer placement", () => {
  test("a wide composer puts every available control on the toolbar", () => {
    expect(resolveFooterPlacement(FULL)).toEqual({
      persona: "inline",
      toolToggles: "inline",
      speech: "inline",
      preview: "inline",
      modelEffort: "inline",
      contextEffort: "inline",
      addFiles: "inline",
      threadClipboard: "inline",
      mic: "inline",
      steer: "inline",
    });
    expect(hasOverflowItems(resolveFooterPlacement(FULL))).toBe(false);
  });

  test("a narrow composer keeps speech in its options panel, preview in the overflow menu, and steer in the tab", () => {
    const placement = resolveFooterPlacement({ ...FULL, condensed: true });

    expect(placement).toEqual({
      persona: "inline",
      toolToggles: "inline",
      speech: "inline",
      preview: "menu",
      modelEffort: "inline",
      contextEffort: "inline",
      addFiles: "inline",
      threadClipboard: "inline",
      mic: "inline",
      steer: "tab",
    });
    expect(hasOverflowItems(placement)).toBe(true);
  });

  test("a surface without threads keeps files and drops only the thread clipboard", () => {
    const placement = resolveFooterPlacement({ ...FULL, hasThreadReferences: false });

    expect(placement).toEqual({ ...resolveFooterPlacement(FULL), threadClipboard: "hidden" });
  });

  test("the compact variant keeps search, memory and speech available in its options panel", () => {
    const placement = resolveFooterPlacement({ ...FULL, condensed: true, compact: true });

    expect(placement.toolToggles).toBe("inline");
    expect(placement.speech).toBe("inline");
  });

  test("text-only surfaces do not offer file attachments", () => {
    expect(resolveFooterPlacement({ ...FULL, hasAttachments: false }).addFiles).toBe("hidden");
  });

  test("controls the surface did not opt into are hidden", () => {
    const placement = resolveFooterPlacement({
      ...FULL,
      personaEnabled: false,
      hasSpeechFriendly: false,
      hasMarkdownPreview: false,
      hasSteer: false,
      showContextEffort: false,
    });

    expect(placement.persona).toBe("hidden");
    expect(placement.speech).toBe("hidden");
    expect(placement.preview).toBe("hidden");
    expect(placement.steer).toBe("hidden");
    expect(placement.contextEffort).toBe("hidden");
    expect(placement.modelEffort).toBe("inline");
    expect(
      hasOverflowItems(
        resolveFooterPlacement({
          ...FULL,
          condensed: true,
          hasSpeechFriendly: false,
          hasMarkdownPreview: false,
          hasSteer: false,
        })
      )
    ).toBe(false);
  });

  test("hideWebMemorySpeechToggles hides speech in every layout", () => {
    const hidden = { ...FULL, hideWebMemorySpeechToggles: true };

    expect(resolveFooterPlacement(hidden).toolToggles).toBe("hidden");
    expect(resolveFooterPlacement(hidden).speech).toBe("hidden");
    expect(resolveFooterPlacement({ ...hidden, condensed: true }).speech).toBe("hidden");
  });

  test("the mic hides while the markdown preview replaces the textarea", () => {
    expect(resolveFooterPlacement({ ...FULL, previewingMarkdown: true }).mic).toBe("hidden");
    expect(
      resolveFooterPlacement({ ...FULL, hasMarkdownPreview: false, previewingMarkdown: true }).mic
    ).toBe("inline");
  });
});
