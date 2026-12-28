import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { useJevStageSelection } from "@/app/sandbox/prototypes/jev-stage/_components/use-jev-stage-selection";

function Stage() {
  const selection = useJevStageSelection();

  return (
    <>
      <button>Sidebar</button>
      <div {...selection} data-testid="stage">
        <nav>Tools</nav>
        <article hidden inert className="stage-piece">
          Old card
        </article>
        <article className="stage-piece">
          <code>DEMO-123</code> <a href="#notes">Notes</a>
        </article>
        <section data-stage-approval>Review task</section>
        <div className="stage-response-copy" role="region" tabIndex={0}>
          Reply
        </div>
        <div className="stage-core-input">
          <button>Send</button>
        </div>
        <aside data-stage-insight>
          <p>Trace</p>
        </aside>
        <div role="dialog">
          <button>Close</button>
        </div>
        <input readOnly aria-label="ID" />
        <textarea aria-label="Note" />
        <div contentEditable suppressContentEditableWarning>
          <span>Draft</span>
        </div>
        <button onKeyDown={(event) => event.preventDefault()}>Handled</button>
      </div>
    </>
  );
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  cleanup();
});

function selected() {
  return window.getSelection()?.toString();
}

test("Select All on blank Stage includes the current cards and reply only", () => {
  const view = render(<Stage />);
  const stage = view.getByTestId("stage");

  fireEvent.pointerDown(view.getByText("Trace"));
  fireEvent.pointerDown(stage);
  expect(fireEvent.keyDown(stage, { key: "a", ctrlKey: true })).toBe(false);
  expect(selected()).toBe("DEMO-123 NotesReview taskReply");
});

test("static text scopes Cmd+A to its area and keyboard focus takes precedence", () => {
  const view = render(<Stage />);
  const stage = view.getByTestId("stage");

  for (const [text, expected] of [
    ["DEMO-123", "DEMO-123 Notes"],
    ["Review task", "Review task"],
    ["Trace", "Trace"],
  ]) {
    expect(fireEvent.pointerDown(view.getByText(text))).toBe(true);
    fireEvent.keyDown(stage, { key: "a", metaKey: true });
    expect(selected()).toBe(expected);
  }
  fireEvent.keyDown(view.getByText("Reply"), { key: "a", ctrlKey: true });
  expect(selected()).toBe("Reply");
  fireEvent.keyDown(view.getByText("Notes"), { key: "a", ctrlKey: true });
  expect(selected()).toBe("DEMO-123 Notes");
});

test("editors, dialog controls, outside focus and other shortcuts keep native selection", () => {
  const view = render(<Stage />);
  const stage = view.getByTestId("stage");

  for (const el of [
    view.getByLabelText("ID"),
    view.getByLabelText("Note"),
    ...["Draft", "Send", "Close", "Sidebar"].map((text) => view.getByText(text)),
  ]) {
    expect(fireEvent.keyDown(el, { key: "a", ctrlKey: true })).toBe(true);
  }
  for (const options of [
    { ctrlKey: false },
    { altKey: true },
    { shiftKey: true },
    { metaKey: true },
    { isComposing: true },
    { key: "c" },
  ]) {
    expect(fireEvent.keyDown(stage, { key: "a", ctrlKey: true, ...options })).toBe(true);
  }
  fireEvent.keyDown(view.getByText("Handled"), { key: "a", ctrlKey: true });
  expect(selected()).toBe("");
});
