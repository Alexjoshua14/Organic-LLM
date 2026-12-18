import { describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";

import { GET } from "@/app/on-device/route";
import { createLocalModel, LocalModelError, mountLocalChat } from "../../public/organic-on-device.mjs";

const requestID = "b7cab3c8-0974-4ca1-899b-19fe90737200";
type Message = { version: number; type: string; id?: string; prompt?: string };
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("on-device web adapter", () => {
  test("requires a native handler and recognizes readiness and unsupported states", async () => {
    expect(createLocalModel(undefined)).toBeNull();
    for (const code of ["available", "unsupportedOS", "deviceNotEligible", "appleIntelligenceNotEnabled", "modelNotReady"]) {
      const postMessage = mock(async () => ({ version: 1, code }));
      const result = await createLocalModel({ postMessage })!.availability();
      expect(result.available).toBe(code === "available");
      expect(result.message.length).toBeGreaterThan(0);
      expect(postMessage.mock.calls).toEqual([[{ version: 1, type: "availability" }]]);
    }
  });

  test("accepts only a correlated reply and rejects invalid prompts before crossing the bridge", async () => {
    const postMessage = mock(async (message: Message) => ({ ...message, code: "ok", text: "A model reply" }));
    const model = createLocalModel({ postMessage }, () => requestID)!;
    await expect(model.generate("   ")).rejects.toThrow("Enter a prompt");
    await expect(model.generate("🙂".repeat(1025))).rejects.toThrow("Enter a prompt");
    expect(postMessage).not.toHaveBeenCalled();
    await expect(model.generate("  Draft a title  ")).resolves.toBe("A model reply");
    expect(postMessage.mock.calls).toEqual([[{ version: 1, type: "generate", id: requestID, prompt: "Draft a title" }]]);

    for (const reply of [
      { version: 1, id: "other", code: "ok", text: "wrong request" },
      { version: 2, id: requestID, code: "ok", text: "wrong version" },
      { version: 1, id: requestID, code: "ok", text: ["wrong type"] },
      { version: 1, id: requestID, code: "ok", text: "🙂".repeat(4097) },
    ]) {
      const badModel = createLocalModel({ postMessage: async () => reply }, () => requestID)!;
      await expect(badModel.generate("test")).rejects.toThrow("invalid model response");
    }
  });

  test("surfaces native rejection and concurrency errors without retrying generation", async () => {
    const postMessage = mock(async () => ({ version: 1, id: requestID, code: "busy" }));
    const model = createLocalModel({ postMessage }, () => requestID)!;
    await expect(model.generate("test")).rejects.toThrow("previous request");
    expect(postMessage).toHaveBeenCalledTimes(1);

    const disconnected = createLocalModel({ postMessage: () => { throw new Error("raw native error"); } })!;
    await expect(disconnected.availability()).rejects.toThrow("Could not communicate");
  });

  test("sends one matching cancel and discards a late generation result", async () => {
    let finish!: (reply: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    const postMessage = mock((message: Message) => message.type === "generate" ? pending : undefined);
    const model = createLocalModel({ postMessage }, () => requestID)!;
    const turn = new AbortController();

    const result = model.generate("test", turn.signal);
    await nextTask();
    turn.abort();
    await expect(result).rejects.toThrow();
    finish({ version: 1, id: requestID, code: "ok", text: "late" });
    expect(postMessage.mock.calls).toEqual([
      [{ version: 1, type: "generate", id: requestID, prompt: "test" }],
      [{ version: 1, type: "cancel", id: requestID }],
    ]);
    await expect(model.generate("another", turn.signal)).rejects.toThrow();
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  test("shows fixed retry and readiness messages for native errors", async () => {
    for (const [code, message] of [
      ["rateLimited", "The on-device model is temporarily rate limited. Try again in a moment."],
      ["timedOut", "The on-device model took too long to reply. Try again."],
      ["modelNotReady", "The model is still preparing. Check availability again in a moment."],
      ["unknownError", "The Organic iPhone app returned an invalid model response."],
    ]) {
      const model = createLocalModel({
        postMessage: async () => ({ version: 1, id: requestID, code, text: "Private diagnostics" }),
      }, () => requestID)!;
      await expect(model.generate("test")).rejects.toThrow(new LocalModelError(message));
    }
  });
});

describe("isolated on-device page", () => {
  test("sets a fail-closed document policy and uses a single nonce-authorized script", async () => {
    const result = GET();
    const policy = result.headers.get("content-security-policy");
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(result.headers.get("x-organic-on-device")).toBe("1");
    const dom = new JSDOM(await result.text());
    try {
      const scripts = Array.from(dom.window.document.scripts);
      expect(scripts).toHaveLength(1);
      expect(scripts[0]?.getAttribute("src")).toBe("/organic-on-device.mjs");
      expect(policy).toContain(`script-src 'nonce-${scripts[0]?.nonce}'`);
      expect(dom.window.document.querySelector("textarea")?.name).toBe("");
      const prompt = dom.window.document.querySelector("textarea");
      const description = dom.window.document.getElementById(prompt?.getAttribute("aria-describedby") ?? "");
      expect(description?.textContent).toContain("keyboard with Full Access can send what you type");
    } finally {
      dom.window.close();
    }
  });

  test("requires explicit selection, handles a single turn, and renders model output as text", async () => {
    const dom = new JSDOM(await GET().text());
    const { document, Event } = dom.window;
    const fetch = mock(() => { throw new Error("unexpected network request"); });
    const postMessage = mock(async (message: Message) => message.type === "availability"
      ? { version: 1, code: "available" }
      : { version: 1, id: message.id, code: "ok", text: "<img src='https://example.test/leak'>" });

    Object.assign(dom.window, { fetch, webkit: { messageHandlers: { organicOnDevice: { postMessage } } } });
    try {
      const send = document.querySelector<HTMLButtonElement>("#send")!;
      const form = document.querySelector("form")!;
      const model = document.querySelector("select")!;
      const prompt = document.querySelector("textarea")!;
      const submit = () => form.dispatchEvent(new Event("submit", { cancelable: true }));

      mountLocalChat(document, dom.window);
      await nextTask();
      expect(send.disabled).toBe(true);
      submit();
      expect(postMessage.mock.calls.filter(([message]) => message.type === "generate")).toHaveLength(0);

      model.value = "apple";
      model.dispatchEvent(new Event("change"));
      expect(send.disabled).toBe(false);
      prompt.value = "A prompt";
      submit();
      submit();
      await nextTask();

      expect(postMessage.mock.calls.filter(([message]) => message.type === "generate")).toHaveLength(1);
      expect(document.getElementById("response")?.textContent).toContain("<img");
      expect(document.querySelector("img")).toBeNull();
      expect(fetch).not.toHaveBeenCalled();

      dom.window.dispatchEvent(new Event("pagehide"));
      expect(prompt.value).toBe("");
      expect(document.getElementById("response")?.textContent).toBe("");
    } finally {
      dom.window.close();
    }
  });

  test("keeps the composer disabled in a regular browser", async () => {
    const dom = new JSDOM(await GET().text());
    try {
      const document = dom.window.document;
      mountLocalChat(document, dom.window);
      expect(document.querySelector("textarea")?.disabled).toBe(true);
      expect(document.getElementById("availability")?.textContent).toContain("Organic iPhone app");
    } finally {
      dom.window.close();
    }
  });
});
