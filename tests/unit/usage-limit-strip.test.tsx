import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { UsageLimitStrip } from "@/components/chat/usage-limit-strip";
import type { SpendLimitView } from "@/lib/chat/spend-limit-resume";
import { render } from "../helpers/render";

afterEach(() => {
  cleanup();
});

const view = (overrides: Partial<SpendLimitView> = {}): SpendLimitView => ({
  visible: true,
  title: "Usage limit reached",
  resumeLine: "in 12m · Resumes tomorrow at 12:00 AM",
  showWaitForMe: true,
  showTryNow: true,
  retrying: false,
  canAutoResume: true,
  delayMs: 12_000,
  pending: { threadId: "t1", text: "hello", resumable: true },
  ...overrides,
});

describe("UsageLimitStrip", () => {
  test("renders title, resume copy, and both controls", () => {
    const screen = render(
      <UsageLimitStrip view={view()} onTryNow={() => {}} onWaitForMe={() => {}} />
    );

    expect(screen.getByRole("status").textContent).toContain("Usage limit reached");
    expect(screen.getByRole("status").textContent).toContain("Resumes tomorrow at 12:00 AM");
    expect(screen.getByRole("button", { name: "Wait for me" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try now" })).toBeTruthy();
  });

  test("Wait for me and Try now call through once", () => {
    const onWaitForMe = mock(() => {});
    const onTryNow = mock(() => {});
    const screen = render(
      <UsageLimitStrip view={view()} onTryNow={onTryNow} onWaitForMe={onWaitForMe} />
    );

    fireEvent.click(screen.getByRole("button", { name: "Wait for me" }));
    fireEvent.click(screen.getByRole("button", { name: "Try now" }));
    expect(onWaitForMe).toHaveBeenCalledTimes(1);
    expect(onTryNow).toHaveBeenCalledTimes(1);
  });

  test("hides while invisible and disables controls while retrying", () => {
    const hidden = render(
      <UsageLimitStrip view={view({ visible: false })} onTryNow={() => {}} onWaitForMe={() => {}} />
    );

    expect(hidden.queryByRole("status")).toBeNull();

    const screen = render(
      <UsageLimitStrip
        view={view({ retrying: true, showWaitForMe: true, showTryNow: true })}
        onTryNow={() => {}}
        onWaitForMe={() => {}}
      />
    );

    expect(screen.getByRole("button", { name: "Trying…" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Wait for me" })).toHaveProperty("disabled", true);
  });

  test("manual mode can show only Try now", () => {
    const screen = render(
      <UsageLimitStrip
        view={view({ showWaitForMe: false, canAutoResume: false })}
        onTryNow={() => {}}
        onWaitForMe={() => {}}
      />
    );

    expect(screen.queryByRole("button", { name: "Wait for me" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try now" })).toBeTruthy();
  });
});
