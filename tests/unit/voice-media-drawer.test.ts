import { describe, expect, test } from "bun:test";

import { voiceOccupiesMediaDrawer } from "@/lib/tts/voice-media-drawer";

describe("voiceOccupiesMediaDrawer", () => {
  test("idle session does not occupy the drawer", () => {
    expect(
      voiceOccupiesMediaDrawer({
        connected: false,
        connecting: false,
        paused: false,
        suppressHostBar: false,
      })
    ).toBe(false);
    expect(voiceOccupiesMediaDrawer(null)).toBe(false);
  });

  test("connected, connecting, or paused occupies unless the host bar is suppressed", () => {
    expect(voiceOccupiesMediaDrawer({ connected: true })).toBe(true);
    expect(voiceOccupiesMediaDrawer({ connecting: true })).toBe(true);
    expect(voiceOccupiesMediaDrawer({ paused: true })).toBe(true);
    expect(
      voiceOccupiesMediaDrawer({
        connected: true,
        suppressHostBar: true,
      })
    ).toBe(false);
  });
});
