import { expect, spyOn, test } from "bun:test";

import {
  narrationParts,
  formatTtsDurationLabel,
  STRATA_ELABORATED_TTS_MAX_CHARS,
} from "@/lib/strata/elaborated-tts";
import {
  narrationCacheKey,
  inlineRecording,
  storedRecording,
  narrationAudio,
  narrationScript,
  recordingVoice,
  standardVoice,
} from "@/lib/strata/narration";

test("partitioning a long reading preserves its full text, including multibyte boundaries", () => {
  for (const source of [
    "One sentence. Two more words! ".repeat(502),
    "One ".repeat(3421),
    "🌊".repeat(2117),
    "A".repeat(3999) + "🌊" + "BC".repeat(4135),
  ]) {
    const parts = narrationParts(source);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("").replaceAll(" ", "")).toBe(source.replaceAll(" ", ""));
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(STRATA_ELABORATED_TTS_MAX_CHARS);
      expect(new TextDecoder().decode(new TextEncoder().encode(part))).toBe(part);
    }
  }
  expect(narrationParts("   ")).toEqual([]);
  expect(formatTtsDurationLabel(59.8)).toBe("1m 00s");
});

test("audio cache keys separate accounts, documents, source revisions, parts and voices", async () => {
  const keys = await Promise.all([
    narrationCacheKey("one", "page", "full", standardVoice, "hash", 0),
    narrationCacheKey("two", "page", "full", standardVoice, "hash", 0),
    narrationCacheKey("one", "second", "full", standardVoice, "hash", 0),
    narrationCacheKey("one", "page", "full", standardVoice, "hash", 1),
    narrationCacheKey("one", "page", "full", "eleven_v3", "hash", 0),
    narrationCacheKey("one", "page", "summary", standardVoice, "hash", 0),
    narrationCacheKey("one", "page", "full", standardVoice, "changed", 0),
  ]);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys[0]).toMatch(/^[a-f0-9]{64}$/);
  expect(await narrationCacheKey("one", "page", "full", standardVoice, "hash", 0)).toBe(keys[0]);
});

test("small recordings round-trip and oversized or corrupt recordings cannot break a page", async () => {
  const saved = await inlineRecording(
    new Blob(["example"], { type: "audio/mpeg" }),
    "test",
    standardVoice,
    "a".repeat(64)
  );
  expect(saved?.ttsPlainText).toBe("test");
  expect(recordingVoice(saved, "summary")).toBe(standardVoice);
  expect(recordingVoice(null, "summary")).toBe(standardVoice);
  expect(recordingVoice({ ...saved!, ttsModel: undefined }, "summary")).toBe("eleven_v3");
  expect(recordingVoice({ ...saved!, ttsModel: undefined }, "full")).toBe(standardVoice);
  expect(recordingVoice({ ...saved!, ttsModel: "eleven_v3" }, "full")).toBe("eleven_v3");
  expect(await (storedRecording(saved!) as Blob).text()).toBe("example");
  expect(storedRecording({ ...saved!, audioBase64: "!invalid!" })).toBeNull();
  expect(
    storedRecording({ ...saved!, audioBase64: undefined, remoteUrl: "file:///invalid" })
  ).toBeNull();
  expect(
    await inlineRecording(
      new Blob([new Uint8Array(1024 * 1024)]),
      "test",
      standardVoice,
      "a".repeat(64)
    )
  ).toBeNull();
});

test("Strata requests bytes and can also read prior JSON audio formats", async () => {
  const signal = new AbortController().signal;
  const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response("audio", { headers: { "content-type": "audio/mpeg" } })
  );
  try {
    expect(await (await narrationAudio("source", standardVoice, signal)).text()).toBe("audio");
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get("accept")).toBe("audio/mpeg");
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      text: "source",
      model: standardVoice,
      skipTransform: true,
    });
    for (const data of [
      { uint8Array: { "0": 65 } },
      { uint8ArrayData: [65] },
      { base64Data: "QQ==" },
      { base64: "QQ==" },
    ]) {
      fetch.mockResolvedValueOnce(Response.json({ data }));
      expect(await (await narrationAudio("source", standardVoice, signal)).text()).toBe("A");
    }
    fetch.mockResolvedValueOnce(Response.json({ data: { uint8Array: [999] } }));
    await expect(narrationAudio("source", standardVoice, signal)).rejects.toThrow("Couldn’t read");
    fetch.mockResolvedValueOnce(new Response("provider diagnostic", { status: 502 }));
    await expect(narrationScript("source", "page", standardVoice, signal)).rejects.toThrow(
      "Couldn’t prepare the summary"
    );
  } finally {
    fetch.mockRestore();
  }
});
