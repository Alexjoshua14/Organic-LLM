import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

// Signed out, so the dialog shows its sign-in notice and never fetches.
const clerk = { ...(await import("@clerk/nextjs")) };
mock.module("@clerk/nextjs", () => ({
  ...clerk,
  useAuth: () => ({ isLoaded: true, userId: null }),
}));

const { ErgonTicketPill } = await import("@/components/chat/ergon-ticket-pill");

afterEach(cleanup);
afterAll(() => {
  mock.module("@clerk/nextjs", () => clerk);
});

test("Escape closes the quick-view and returns focus to the pill that opened it", async () => {
  const view = render(<ErgonTicketPill id="COA-926" />);
  const pill = view.getByRole("button", { name: "Open Ergon ticket COA-926" });

  // A pointer click (Safari, synthetic events) leaves focus on the body, so Radix alone would
  // restore focus there; the pill must still get it back.
  fireEvent.click(pill);
  const dialog = await view.findByRole("dialog");

  fireEvent.keyDown(dialog, { key: "Escape" });

  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(pill));
});
