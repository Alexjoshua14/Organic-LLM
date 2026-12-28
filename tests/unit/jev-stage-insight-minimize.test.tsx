import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { Dialog } from "radix-ui";

import { JevStageInsightPanel } from "@/components/jev-stage/insight-panel";

afterEach(cleanup);

test("Insight minimizes to a tab and restores, with focus on the control that undoes it", () => {
  const view = render(
    <Dialog.Root open={false}>
      <JevStageInsightPanel insights={[]} onEval={async () => undefined} />
    </Dialog.Root>
  );
  const scope = within(view.container);
  const minimize = scope.getByRole("button", { name: "Minimize Insight" });
  const panel = scope.getByRole("complementary", { name: "Jev insight" });

  expect(minimize.getAttribute("aria-expanded")).toBe("true");
  expect(minimize.getAttribute("aria-controls")).toBe(panel.id);

  fireEvent.click(minimize);
  const restore = scope.getByRole("button", { name: "Show Insight" });

  expect(restore.getAttribute("aria-expanded")).toBe("false");
  expect(restore.getAttribute("aria-controls")).toBe(panel.id);
  expect(panel.hasAttribute("inert")).toBe(true);
  expect(scope.queryByRole("complementary", { name: "Jev insight" })).toBeNull();
  expect(document.activeElement).toBe(restore);

  fireEvent.click(restore);
  expect(scope.getByRole("complementary", { name: "Jev insight" })).toBe(panel);
  expect(document.activeElement).toBe(scope.getByRole("button", { name: "Minimize Insight" }));
});
