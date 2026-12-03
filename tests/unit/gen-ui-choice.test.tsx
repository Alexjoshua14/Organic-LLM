import { afterEach, describe, expect, mock, test } from "bun:test";
import type { UIMessage } from "ai";
import { cleanup, fireEvent } from "@testing-library/react";
import { useState } from "react";

import { render } from "../helpers/render";

import { GenUIToolResult } from "@/components/chat/gen-ui/GenUIToolResult";
import { ChoiceProvider } from "@/components/chat/gen-ui/choice-context";
import { convertMessageToUIMessage, convertUIMessageToMessage } from "@/lib/chat/message-transform";
import type { ChoiceReply } from "@/lib/chat/gen-ui-choice";
import {
  ChoiceBlockSchema,
  GenUIBlockSchema,
  genUIBlockToMarkdown,
  genUIBlockToMarkdownLoose,
} from "@/lib/schemas/gen-ui";
import { UIMessageSchema } from "@/lib/schemas/chat";
import { FIXTURE_CHOICE, FIXTURE_CHOICE_MULTIPLE } from "@/lib/schemas/gen-ui/fixtures";

afterEach(cleanup);

const source = { messageId: "question", toolCallId: "tool-1" };
const assistant: UIMessage = {
  id: source.messageId,
  role: "assistant",
  parts: [
    {
      type: "dynamic-tool",
      state: "output-available",
      toolName: "render_gen_ui",
      toolCallId: source.toolCallId,
      input: { block: FIXTURE_CHOICE },
      output: { block: FIXTURE_CHOICE },
    },
  ],
};
const submit = mock((_reply: ChoiceReply, _text: string) => {});
const focusComposer = mock(() => {});

function thread(block = FIXTURE_CHOICE, messages = [assistant], disabled = false) {
  return (
    <ChoiceProvider actions={{ submit, focusComposer }} disabled={disabled} messages={messages}>
      <GenUIToolResult
        messageId={source.messageId}
        output={{ block }}
        partIndex={0}
        toolCallId={source.toolCallId}
      />
    </ChoiceProvider>
  );
}

describe("choice schema and markdown", () => {
  test("accepts a single or multiple choice and enforces the option bounds", () => {
    expect(GenUIBlockSchema.parse(FIXTURE_CHOICE)).toEqual(FIXTURE_CHOICE);
    expect(GenUIBlockSchema.parse(FIXTURE_CHOICE_MULTIPLE)).toEqual(FIXTURE_CHOICE_MULTIPLE);
    expect(
      ChoiceBlockSchema.safeParse({ ...FIXTURE_CHOICE, options: [{ label: "One" }] }).success
    ).toBe(false);
    expect(
      ChoiceBlockSchema.safeParse({
        ...FIXTURE_CHOICE,
        options: Array.from({ length: 7 }, (_, i) => ({ label: `Option ${i}` })),
      }).success
    ).toBe(false);
    expect(
      ChoiceBlockSchema.safeParse({
        ...FIXTURE_CHOICE,
        options: [{ label: "Save" }, { label: " save " }],
      }).success
    ).toBe(false);
    expect(
      ChoiceBlockSchema.safeParse({
        ...FIXTURE_CHOICE,
        options: [{ label: "Publish", detail: "Line one\nLine two" }, { label: "Skip" }],
      }).success
    ).toBe(false);
  });

  test("markdown preserves the question, options, and reply instructions", () => {
    const markdown = genUIBlockToMarkdown(FIXTURE_CHOICE_MULTIPLE);

    expect(markdown).toStartWith(FIXTURE_CHOICE_MULTIPLE.question);
    expect(markdown).toContain("- Comment on ORC-42 — Record the approved handoff date.");
    expect(markdown).toContain("Reply with one or more choices.");
    expect(markdown).toContain("You can also write your own reply.");
    expect(
      genUIBlockToMarkdownLoose({ ...FIXTURE_CHOICE, options: [{ label: "Keep draft" }] })
    ).toContain("- Keep draft");
  });
});

describe("choice submit and hydrate", () => {
  test("single select sends the checked action as a user reply", () => {
    submit.mockClear();
    const view = render(thread());
    const send = view.getByRole("button", { name: "Submit choice" }) as HTMLButtonElement;

    expect(send.disabled).toBe(true);
    fireEvent.click(view.getByRole("radio", { name: "Publish release notes" }));
    fireEvent.click(view.getByRole("radio", { name: "Keep the draft" }));
    fireEvent.click(send);

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(
      { ...source, selected: [1] },
      `My selection for “${FIXTURE_CHOICE.question}”\n\n- Keep the draft — Leave the wiki as it is.`
    );
  });

  test("checkboxes send multiple actions, and a stored user reply restores their chips", () => {
    submit.mockClear();
    const view = render(thread(FIXTURE_CHOICE_MULTIPLE));

    fireEvent.click(view.getByRole("checkbox", { name: "Create a release checklist" }));
    fireEvent.click(view.getByRole("checkbox", { name: "Comment on ORC-42" }));
    fireEvent.click(view.getByRole("button", { name: "Submit choice" }));

    const [reply, text] = submit.mock.calls[0]!;
    const userMessage: UIMessage = {
      id: "reply",
      role: "user",
      parts: [{ type: "text", text }],
      metadata: { genUiChoice: reply },
    };

    expect(text).toContain("- Comment on ORC-42");
    expect(text).toContain("- Create a release checklist");
    expect(text).not.toContain("Update the milestone");

    const requestMessage = UIMessageSchema.parse(userMessage) as UIMessage;
    const row = convertUIMessageToMessage(requestMessage, "thread")!;
    const restored = convertMessageToUIMessage(row)!;

    view.unmount();
    const reloaded = render(thread(FIXTURE_CHOICE_MULTIPLE, [assistant, restored]));

    expect(reloaded.queryAllByRole("checkbox")).toHaveLength(0);
    expect(reloaded.getByRole("status").textContent).toBe(
      "Comment on ORC-42Create a release checklist"
    );
    expect(reloaded.queryByText("Update the milestone")).toBeNull();
  });

  test("Something else focuses the composer and a plain reply leaves the card collapsed", () => {
    focusComposer.mockClear();
    submit.mockClear();
    const view = render(thread());

    fireEvent.click(view.getByRole("button", { name: "Something else" }));
    expect(focusComposer).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();

    view.unmount();
    const reloaded = render(
      thread(FIXTURE_CHOICE, [
        assistant,
        { id: "reply", role: "user", parts: [{ type: "text", text: "Wait until Friday." }] },
      ])
    );

    expect(reloaded.queryByText(FIXTURE_CHOICE.question)).toBeNull();
    expect(reloaded.queryByRole("status")).toBeNull();
  });

  test("a background assistant update preserves a pending choice", () => {
    const view = render(
      thread(FIXTURE_CHOICE, [
        assistant,
        { id: "update", role: "assistant", parts: [{ type: "text", text: "The draft is ready." }] },
      ])
    );

    expect(view.getAllByRole("radio")).toHaveLength(2);
  });

  test("submitting replaces the controls with the selected chip in the live thread", async () => {
    function LiveThread() {
      const [messages, setMessages] = useState([assistant]);

      return (
        <ChoiceProvider
          actions={{
            focusComposer,
            submit: (reply, text) =>
              setMessages([
                assistant,
                {
                  id: "reply",
                  role: "user",
                  parts: [{ type: "text", text }],
                  metadata: { genUiChoice: reply },
                },
              ]),
          }}
          disabled={false}
          messages={messages}
        >
          <GenUIToolResult
            messageId={source.messageId}
            output={FIXTURE_CHOICE}
            partIndex={0}
            toolCallId={source.toolCallId}
          />
        </ChoiceProvider>
      );
    }

    const view = render(<LiveThread />);

    fireEvent.click(view.getByRole("radio", { name: "Keep the draft" }));
    fireEvent.click(view.getByRole("button", { name: "Submit choice" }));

    expect((await view.findByRole("status")).textContent).toBe("Keep the draft");
    expect(view.queryAllByRole("radio")).toHaveLength(0);
  });

  test("disables choices while the conversation is busy", () => {
    const view = render(thread(FIXTURE_CHOICE, [assistant], true));

    expect(view.getByRole("group").hasAttribute("disabled")).toBe(true);
  });

  test("a thread without choice actions shows the markdown fallback", () => {
    const view = render(
      <GenUIToolResult
        messageId={source.messageId}
        output={{ block: FIXTURE_CHOICE }}
        partIndex={0}
      />
    );

    expect(view.getByText(/Reply with one choice/)).toBeTruthy();
    expect(view.queryAllByRole("radio")).toHaveLength(0);
  });
});
