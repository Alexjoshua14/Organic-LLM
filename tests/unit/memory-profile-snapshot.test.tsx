import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";

import { announceMemoryChange } from "@/components/memory/memory-change";
import { ProfileView } from "@/components/settings/profile/ProfileView";

const originalFetch = globalThis.fetch;
const owner = { clerk_user_id: "fictional-owner", display_name: "Ellis" };
const earlier = {
  headline: "Earlier headline",
  sections: [{ id: "travel", title: "Travel", body: "Normally takes the night train." }],
};
const snapshot = { data: { source: "llm-generated", tree: earlier }, previous: true };
const hidden = { data: null, previous: true };

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

test("a superseded profile is hidden until inspected and disappears after another change", async () => {
  const requests: string[] = [];
  globalThis.fetch = (async (path: string) => {
    requests.push(path);
    return Response.json(path.endsWith("?view=saved") ? snapshot : hidden);
  }) as typeof fetch;
  const view = render(<ProfileView profile={owner} />);
  const show = await view.findByText("View earlier profile");
  expect(requests).toEqual(["/api/profile/tree"]);
  expect(view.queryByText(earlier.headline)).toBeNull();
  fireEvent.click(show);
  await view.findByText(earlier.headline);
  expect(requests.at(-1)).toBe("/api/profile/tree?view=saved");
  expect(view.queryByRole("button", { name: /edit headline/i })).toBeNull();
  act(() => announceMemoryChange());
  await view.findByText("View earlier profile");
  expect(requests.at(-1)).toBe("/api/profile/tree");
  expect(view.queryByText(earlier.headline)).toBeNull();
});

test("a late profile response cannot repaint a superseded view", async () => {
  let finish!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let requests = 0;
  globalThis.fetch = (async () =>
    ++requests === 1 ? first : Response.json(hidden)) as typeof fetch;
  const view = render(<ProfileView profile={owner} />);
  act(() => announceMemoryChange());
  await view.findByText("View earlier profile");
  await act(async () => {
    finish(Response.json({ ...snapshot, previous: false }));
    await first;
  });
  expect(requests).toBe(2);
  expect(view.queryByText(earlier.headline)).toBeNull();
});
