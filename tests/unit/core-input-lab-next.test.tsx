import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

import * as composer from "@/components/chat/core-input";

const renderComposer = ({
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
);

let restoreComposer: () => void;
beforeEach(() => {
  const stub = spyOn(composer, "CoreInput").mockImplementation(renderComposer);
  restoreComposer = () => stub.mockRestore();
});

describe("CurrentCoreInputPreview Next elevation (COA-906)", () => {
  afterEach(() => {
    cleanup();
    restoreComposer();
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
