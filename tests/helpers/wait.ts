import { waitFor } from "@testing-library/react";

type WaitOptions = {
  /** Names what is awaited in the timeout message, which has no DOM dump to say it. */
  label?: string;
  /** Milliseconds before giving up. Leave it at the default unless the wait is a real delay. */
  timeout?: number;
  interval?: number;
};

/**
 * Polls `condition` until it returns true.
 *
 * Use this instead of `waitFor(() => expect(element)...)`, `waitFor(() => getByRole(...))` and
 * `findByRole`. Every failed poll of those builds an error that prints the DOM: Bun formats a jsdom
 * element for a failed `expect(el).toBeNull()` in 1-3 s on the Pi, and a missed `getByRole` lists
 * the accessible roles in 70-400 ms. The event loop is blocked that whole time, so the 1 s `waitFor`
 * timeout fires on the first failed poll. A failed poll here throws a short string.
 *
 *   await waitUntil(() => !view.queryByRole("dialog"), { label: "dialog closed" });
 *   await waitUntil(() => view.queryByText("Saved") !== null);
 */
export async function waitUntil(condition: () => boolean, options: WaitOptions = {}): Promise<void> {
  const { label = "condition", ...rest } = options;

  await waitFor(() => {
    if (!condition()) throw new Error(`waitUntil: ${label} not met`);
  }, rest);
}

/**
 * Resolves with the first non-null result of `query`, a `queryBy*` or `querySelector` call. The
 * quiet replacement for `findBy*`: a miss is `null`, not a thrown error that prints the DOM.
 *
 *   const dialog = await waitForElement(() => view.queryByRole("dialog", { name: "Guide" }));
 */
export async function waitForElement<T>(
  query: () => T | null | undefined,
  options: WaitOptions = {}
): Promise<T> {
  const { label = "element", ...rest } = options;

  return waitFor(() => {
    const found = query();

    if (found === null || found === undefined) throw new Error(`waitForElement: ${label} not found`);

    return found;
  }, rest);
}
