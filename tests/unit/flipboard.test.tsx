import { afterEach, expect, test } from "bun:test";
import { cleanup, render, waitFor } from "@testing-library/react";

import { Flipboard } from "@/components/molecules/flipboard/flipboard";

afterEach(cleanup);

test("counts on from the shown number inside a sentence", async () => {
  const seen: number[] = [];
  const view = render(<Flipboard inline durationMs={60} startNumber={0} targetNumber={10} />);
  const read = () => Number(view.container.textContent);

  expect(view.container.querySelector("p")).toBeNull();
  await waitFor(() => expect(read()).toBe(10));

  const observer = new MutationObserver(() => seen.push(read()));

  observer.observe(view.container, { characterData: true, childList: true, subtree: true });
  view.rerender(<Flipboard inline durationMs={60} startNumber={0} targetNumber={20} />);
  await waitFor(() => expect(read()).toBe(20));
  observer.disconnect();
  expect(Math.min(20, ...seen)).toBeGreaterThanOrEqual(10);
});

test("shows the final number at once when it has no duration", () => {
  const view = render(<Flipboard inline durationMs={0} targetNumber={13} />);

  expect(view.container.textContent).toBe("13");
});
