import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

mock.module("@/components/chat/core-input", () => ({
  CoreInput: ({
    className,
    submitVariant,
    initialDraft,
  }: {
    className?: string;
    submitVariant?: string;
    initialDraft?: string;
  }) => (
    <div
      data-testid="core-input-stub"
      data-submit-variant={submitVariant ?? "default"}
      data-draft={initialDraft ?? ""}
      className={className}
    />
  ),
}));

describe("CurrentCoreInputPreview Next elevation (COA-906)", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  test("current variant has no Next marker and default submit", async () => {
    const { CurrentCoreInputPreview } = await import(
      "@/app/sandbox/prototypes/ui-v2-snapshot/_components/current-core-input-preview"
    );
    const view = render(<CurrentCoreInputPreview />);

    expect(view.queryByTestId("core-input-lab-next")).toBeNull();
    expect(view.getByTestId("core-input-stub").getAttribute("data-submit-variant")).toBe("default");
  });

  test("v2 / Next wraps the composer and uses organic-glass submit", async () => {
    const { CurrentCoreInputPreview } = await import(
      "@/app/sandbox/prototypes/ui-v2-snapshot/_components/current-core-input-preview"
    );
    const view = render(<CurrentCoreInputPreview variant="v2" />);

    expect(view.getByTestId("core-input-lab-next")).toBeTruthy();
    expect(view.getByTestId("core-input-stub").getAttribute("data-submit-variant")).toBe(
      "organic-glass"
    );
    expect(view.getByTestId("core-input-stub").getAttribute("data-draft")?.length).toBeGreaterThan(
      0
    );
  });
});
