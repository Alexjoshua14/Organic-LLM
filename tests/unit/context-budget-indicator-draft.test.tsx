import { describe, expect, test } from "bun:test";
import { render, within } from "@testing-library/react";

import {
  ContextBudgetIndicatorView,
  ContextBudgetPopover,
} from "@/components/chat/context-budget-indicator";
import { computeNewThreadDefaultBudget } from "@/lib/chat/context-budget";
import { ensureDom } from "../helpers/render";

ensureDom();

const budget = computeNewThreadDefaultBudget({ modelId: "openai/gpt-6-sol" });

describe("ContextBudgetIndicatorView draft count", () => {
  test("is a bare ring while nothing is typed", () => {
    const view = render(<ContextBudgetIndicatorView budget={budget} />);
    const badge = within(view.container).getByRole("button");

    expect(badge.textContent).toBe("");
    expect(badge.getAttribute("aria-label")).not.toContain("your message");
    view.unmount();
  });

  test("shows the typed message's tokens beside the ring, compact past 10k", () => {
    const view = render(<ContextBudgetIndicatorView budget={budget} draftTokens={1_240} />);
    const badge = within(view.container).getByRole("button");

    expect(badge.textContent).toBe("1,240 tok");
    expect(badge.getAttribute("aria-label")).toContain("your message about 1,240 tokens");

    view.rerender(<ContextBudgetIndicatorView budget={budget} draftTokens={12_400} />);
    expect(badge.textContent).toBe("12k tok");
    view.unmount();
  });
});

test("a partial estimate never claims coverage or remaining capacity for the whole thread", () => {
  const loaded = { ...budget, packedMessageCount: 10, totalThreadMessages: 10 };
  const view = render(<ContextBudgetIndicatorView budget={loaded} partialHistory />);
  const badge = within(view.container).getByRole("button");

  expect(badge.getAttribute("aria-label")).toContain("loaded messages only");
  expect(badge.getAttribute("aria-label")).not.toContain("100% thread");
  view.rerender(<ContextBudgetPopover budget={loaded} partialHistory />);
  expect(view.container.textContent).toContain("Earlier messages can still be included");
  expect(view.container.textContent).not.toContain("Free input space");
  view.rerender(<ContextBudgetPopover budget={loaded} />);
  expect(view.container.textContent).toContain("Thread in context");
  expect(view.container.textContent).toContain("Free input space");
  view.unmount();
});
