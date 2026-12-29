import { afterEach, expect, spyOn, test } from "bun:test";
import * as ai from "ai";
import { NextRequest } from "next/server";

import * as gate from "@/lib/api/tts-gate";
import { POST } from "@/app/api/ai/tts/route";

const restores: { mockRestore(): void }[] = [];
afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
});
function request(accept = "audio/mpeg", body = JSON.stringify({ text: "Synthetic script" })) {
  return new NextRequest("https://app.test/api/ai/tts", {
    method: "POST",
    headers: { accept },
    body,
  });
}
function setup() {
  const auth = spyOn(gate, "requireTtsActor").mockResolvedValue({
    data: { sbUserId: "profile" },
    error: null,
  });
  const speech = spyOn(ai, "generateSpeech").mockResolvedValue({
    audio: { uint8Array: new Uint8Array([1, 4, 9]), mediaType: "audio/mpeg" },
  } as never);
  restores.push(auth, speech);
  return { auth, speech };
}
test("Strata opts into private binary narration and existing JSON callers keep their response", async () => {
  const { speech, auth } = setup();
  const req = request();
  const binary = await POST(req);
  expect(auth).toHaveBeenCalledWith("Synthetic script".length);
  expect(binary.headers.get("cache-control")).toBe("private, no-store");
  expect(binary.headers.get("content-type")).toBe("audio/mpeg");
  expect([...new Uint8Array(await binary.arrayBuffer())]).toEqual([1, 4, 9]);
  expect(speech.mock.calls[0][0].abortSignal).toBe(req.signal);
  const json = await POST(request("*/*"));
  expect(await json.json()).toMatchObject({ data: { uint8Array: { "0": 1, "1": 4, "2": 9 } } });
  expect(speech).toHaveBeenCalledTimes(2);
});
test("bad inputs and failed gates do not dispatch, and speech errors stay private", async () => {
  const { speech, auth } = setup();
  expect((await POST(request("audio/mpeg", "{bad"))).status).toBe(400);
  auth.mockResolvedValueOnce({ data: null, error: new Response("Forbidden", { status: 403 }) });
  expect((await POST(request())).status).toBe(403);
  expect(speech).not.toHaveBeenCalled();
  speech.mockRejectedValueOnce(new Error("private speech response"));
  const error = await POST(request());
  expect(error.status).toBe(502);
  expect(await error.text()).not.toContain("private speech");
});
