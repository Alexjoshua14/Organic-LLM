import { afterEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import {
  LUMEN_RESULT_AFTER_MS,
  lumenPressTarget,
  useLumenRequest,
} from "@coalescence-labs/design/lumen";

afterEach(() => cleanup());

function scope(html: string) {
  const root = document.createElement("div");

  root.className = "organic-lumen-scope";
  root.innerHTML = html;
  document.body.append(root);

  return root;
}

test("a press lights the control it landed on, not its icon or a control the scope skips", () => {
  const root = scope(`
    <button id="tool"><svg id="icon"></svg></button>
    <button id="off" disabled>Off</button>
    <button id="chip" class="composer-tool-chip">Chip</button>
    <span class="home-composer-lumen-host"><button id="send">Send</button></span>
    <p>Read <a id="prose" href="/docs">the docs</a></p>
    <a id="back" href="/sandbox">Back</a>
    <div id="plain">Text</div>
  `);
  const target = (id: string) => lumenPressTarget(root, root.querySelector(`#${id}`));

  expect(target("icon")?.id).toBe("tool");
  expect(target("back")?.id).toBe("back");
  expect(target("off")).toBeNull();
  expect(target("chip")).toBeNull();
  expect(target("send")).toBeNull();
  expect(target("prose")).toBeNull();
  expect(target("plain")).toBeNull();
  root.remove();
});

test("a request breathes while pending and pulses its result only when it was slow", async () => {
  let now = 0;
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  const { result } = renderHook(() => useLumenRequest());
  let finish!: (ok: boolean) => void;

  let tracked!: Promise<boolean>;

  act(() => {
    tracked = result.current.track(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
      (ok) => ok
    );
  });
  expect(result.current.props["data-lumen-pending"]).toBe("");

  now = LUMEN_RESULT_AFTER_MS + 1;
  await act(async () => {
    finish(false);
    await tracked;
  });
  expect(result.current.props["data-lumen-pending"]).toBeUndefined();
  expect(result.current.props["data-lumen-result"]).toBe("failure");

  // A quick request settles quietly.
  now = 0;
  await act(async () => {
    await result.current.track(Promise.resolve(true));
  });
  expect(result.current.props["data-lumen-result"]).toBeUndefined();
  clock.mockRestore();
});
