import { afterEach, expect, test } from "bun:test";
import { cleanup, render, waitFor } from "@testing-library/react";

import { useFlipboardNumber } from "@/components/molecules/flipboard/flipboard";

afterEach(cleanup);

function Count({ value, durationMs }: { value: number; durationMs: number }) {
  return <span>{useFlipboardNumber(value, durationMs, "increment")}</span>;
}

test("opens on the current total, then counts on from it", async () => {
  const seen: number[] = [];
  const view = render(<Count durationMs={60} value={10} />);
  const read = () => Number(view.container.textContent);

  expect(read()).toBe(10);
  const observer = new MutationObserver(() => seen.push(read()));

  observer.observe(view.container, { characterData: true, childList: true, subtree: true });
  view.rerender(<Count durationMs={60} value={20} />);
  await waitFor(() => expect(read()).toBe(20));
  observer.disconnect();
  expect(Math.min(20, ...seen)).toBeGreaterThanOrEqual(10);
});

test("shows the new total at once when it has no duration", () => {
  const view = render(<Count durationMs={0} value={10} />);

  view.rerender(<Count durationMs={0} value={20} />);
  expect(view.container.textContent).toBe("20");
});
