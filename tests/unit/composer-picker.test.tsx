import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { useState } from "react";

import { render } from "../helpers/render";

import { ComposerPicker } from "@/components/chat/core-input/controls/composer-picker";

const options = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

function Example({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState("medium");

  return (
    <ComposerPicker
      disabled={disabled}
      label="Reasoning effort"
      options={options}
      value={value}
      onValueChange={setValue}
    >
      {options.find((option) => option.value === value)?.label}
    </ComposerPicker>
  );
}

afterEach(cleanup);

describe("ComposerPicker", () => {
  test("is non-modal: opening it leaves the page scrollable and visible to assistive tech", async () => {
    const view = render(
      <>
        <p>Thread</p>
        <Example />
      </>
    );
    const trigger = view.getByRole("button", { name: "Reasoning effort: Medium" });

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    // Radix names the menu after its trigger.
    await view.findByRole("menu", { name: "Reasoning effort: Medium" });
    // Radix Select hid siblings and locked body scroll here; the menu must not.
    expect(view.getByText("Thread").closest("[aria-hidden='true']")).toBeNull();
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  test("a touch press alone does not open it (it may start a scroll); the tap does", async () => {
    const view = render(<Example />);
    const trigger = view.getByRole("button", { name: "Reasoning effort: Medium" });

    fireEvent.pointerDown(trigger, { pointerType: "touch", button: 0 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.queryByRole("menu")).toBeNull();
    fireEvent.click(trigger);
    expect(await view.findByRole("menu")).toBeTruthy();
  });

  test("keyboard open lands on the current choice; a choice updates the name and returns focus", async () => {
    const view = render(<Example />);
    const trigger = view.getByRole("button", { name: "Reasoning effort: Medium" });

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const current = await view.findByRole("menuitemradio", { name: "Medium" });

    expect(current.getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(current));
    const high = view.getByRole("menuitemradio", { name: "High" });

    high.focus();
    fireEvent.keyDown(high, { key: "Enter" });
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Reasoning effort: High" })).toBeTruthy()
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  test("Escape closes without a change; a disabled picker names no value", async () => {
    const view = render(<Example />);
    const trigger = view.getByRole("button", { name: "Reasoning effort: Medium" });

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(await view.findByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(view.queryByRole("menu")).toBeNull());
    expect(view.getByRole("button", { name: "Reasoning effort: Medium" })).toBeTruthy();
    cleanup();

    const disabled = render(<Example disabled />);

    expect(
      disabled.getByRole("button", { name: "Reasoning effort" }).hasAttribute("disabled")
    ).toBe(true);
  });
});
