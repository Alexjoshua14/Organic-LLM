import { afterEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import {
  LUMEN_PRESS_CLEAR_MS,
  LUMEN_RESULT_AFTER_MS,
  lumenPressTarget,
  useLumenActivity,
  useLumenPress,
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

test("repeated presses keep one mark that always clears, and reduced motion marks nothing", async () => {
  const root = scope(`<button id="tool">Grid</button>`);
  const tool = root.querySelector<HTMLButtonElement>("#tool")!;
  const matchMedia = window.matchMedia;
  let reduced = false;

  // A live list, like the browser's: `matches` follows the setting.
  window.matchMedia = ((query: string) =>
    ({
      media: query,
      get matches() {
        return reduced;
      },
    }) as unknown as MediaQueryList) as typeof matchMedia;
  try {
    renderHook(() => useLumenPress({ current: root }));

    tool.click();
    tool.click();
    expect(tool.hasAttribute("data-lumen-press")).toBe(true);
    // No animation runs in the test DOM, so the bound clears it.
    await new Promise((resolve) => setTimeout(resolve, LUMEN_PRESS_CLEAR_MS + 50));
    expect(tool.hasAttribute("data-lumen-press")).toBe(false);

    reduced = true;
    tool.click();
    expect(tool.hasAttribute("data-lumen-press")).toBe(false);
  } finally {
    window.matchMedia = matchMedia;
    root.remove();
  }
});

test("activity a control stands for pulses success or failure only when it was slow", async () => {
  // A short threshold stands in for the 2 second default.
  const afterMs = 20;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const { result, rerender } = renderHook(
    ({ pending, failed }) => useLumenActivity(pending, failed, afterMs),
    { initialProps: { pending: true, failed: false } }
  );
  const settle = (failed: boolean) => act(() => rerender({ pending: false, failed }));

  expect(result.current.props["data-lumen-pending"]).toBe("");
  await wait(afterMs * 2);
  settle(true);
  await waitFor(() => expect(result.current.props["data-lumen-result"]).toBe("failure"));

  rerender({ pending: true, failed: false });
  expect(result.current.props["data-lumen-result"]).toBeUndefined();
  await wait(afterMs * 2);
  settle(false);
  await waitFor(() => expect(result.current.props["data-lumen-result"]).toBe("success"));

  // A quick settle reports nothing new.
  const { result: quick, rerender: rerenderQuick } = renderHook(
    ({ pending }) => useLumenActivity(pending, false, afterMs),
    { initialProps: { pending: true } }
  );

  act(() => rerenderQuick({ pending: false }));
  await act(() => wait(afterMs * 2));
  expect(quick.current.props["data-lumen-result"]).toBeUndefined();
  expect(LUMEN_RESULT_AFTER_MS).toBe(2_000);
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
