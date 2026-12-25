import { afterEach, describe, expect, mock, test } from "bun:test";
import type { UIMessage } from "ai";
import { cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { render } from "../helpers/render";
import { waitForElement } from "../helpers/wait";

import { GenUIToolResult } from "@/components/chat/gen-ui/GenUIToolResult";
import { ChoiceProvider } from "@/components/chat/gen-ui/choice-context";
import { convertMessageToUIMessage, convertUIMessageToMessage } from "@/lib/chat/message-transform";
import { readChoiceThread, type ChoiceReply } from "@/lib/chat/gen-ui-choice";
import {
  ChoiceBlockSchema,
  GenUIBlockSchema,
  genUIBlockToMarkdown,
  genUIBlockToMarkdownLoose,
} from "@/lib/schemas/gen-ui";
import { UIMessageSchema } from "@/lib/schemas/chat";
import { choiceReplyText, type ChoiceBlock } from "@/lib/schemas/gen-ui/choice";
import { FIXTURE_CHOICE, FIXTURE_CHOICE_MULTIPLE } from "@/lib/schemas/gen-ui/fixtures";

afterEach(cleanup);

const source = { messageId: "question", toolCallId: "tool-1" };
function offer(block: ChoiceBlock): UIMessage {
  return {
    id: source.messageId,
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        state: "output-available",
        toolName: "render_gen_ui",
        toolCallId: source.toolCallId,
        input: { block },
        output: { block },
      },
    ],
  };
}

const assistant = offer(FIXTURE_CHOICE);
const submit = mock((_reply: ChoiceReply, _text: string) => {});

function thread(block = FIXTURE_CHOICE, messages = [offer(block)], disabled = false) {
  return (
    <ChoiceProvider actions={{ submit }} disabled={disabled} messages={messages}>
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
    const publish = view.getByRole("radio", { name: "Publish release notes" });
    const keep = view.getByRole("radio", { name: "Keep the draft" });
    const submitShell = send.closest(".home-composer-lumen-host");

    expect(send.disabled).toBe(true);
    expect(submitShell?.querySelector(".home-composer-lumen-rim")).toBeNull();
    fireEvent.click(publish);
    expect(publish.closest("label")?.classList.contains("text-muted-foreground")).toBe(false);
    expect(keep.closest("label")?.classList.contains("text-muted-foreground")).toBe(true);
    expect(
      publish.closest(".chat-style-card-stage")?.querySelector(".chat-style-lumen-rim")
    ).toBeTruthy();
    expect(submitShell?.querySelector(".home-composer-lumen-rim")).toBeTruthy();
    fireEvent.click(keep);
    expect(
      publish.closest(".chat-style-card-stage")?.querySelector(".chat-style-lumen-rim")
    ).toBeNull();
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
    expect(
      view
        .getByRole("checkbox", { name: "Comment on ORC-42" })
        .closest("label")
        ?.classList.contains("text-muted-foreground")
    ).toBe(false);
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
    const reloaded = render(
      thread(FIXTURE_CHOICE_MULTIPLE, [offer(FIXTURE_CHOICE_MULTIPLE), restored])
    );

    expect(reloaded.queryAllByRole("checkbox")).toHaveLength(0);
    expect(reloaded.getByRole("status").textContent).toBe(
      `${FIXTURE_CHOICE_MULTIPLE.question} You chose Comment on ORC-42 and Create a release checklist`
    );
    expect(reloaded.queryByText("Update the milestone")).toBeNull();
  });

  test.each([FIXTURE_CHOICE, FIXTURE_CHOICE_MULTIPLE])(
    "clicking Something else replaces the label in place and focuses the answer ($mode)",
    async (block) => {
      const user = userEvent.setup({ document });
      const view = render(thread(block, [offer(block)]));
      const label = view.getByText("Something else");
      const row = label.closest(".chat-style-card");

      await user.click(label);

      const answer = view.getByRole("textbox", { name: "Your answer" });

      expect(answer.closest(".chat-style-card")).toBe(row);
      expect(label.closest(".sr-only")).toBeTruthy();
      expect(document.activeElement).toBe(answer);
    }
  );

  test("enters a single custom answer from the keyboard and reopens its receipt", async () => {
    submit.mockClear();
    const user = userEvent.setup({ document });
    const view = render(thread());
    const listed = view.getByRole("radio", { name: "Keep the draft" }) as HTMLInputElement;
    const other = view.getByRole("radio", { name: "Something else" }) as HTMLInputElement;
    const send = view.getByRole("button", { name: "Submit choice" }) as HTMLButtonElement;

    expect(view.getAllByRole("radio").at(-1)).toBe(other);
    expect(view.queryByRole("textbox", { name: "Your answer" })).toBeNull();
    expect(other.name).toBe(listed.name);
    await user.click(listed);
    other.focus();
    await user.keyboard(" ");
    expect(other.checked).toBe(true);
    expect(listed.checked).toBe(false);

    const field = view.getByRole("textbox", { name: "Your answer" });

    expect(document.activeElement).toBe(field);
    expect(send.disabled).toBe(true);
    expect(
      field.closest(".home-composer-lumen-host")?.querySelector(".home-composer-lumen-rim")
    ).toBeTruthy();
    expect(
      send.closest(".home-composer-lumen-host")?.querySelector(".home-composer-lumen-rim")
    ).toBeNull();
    await user.type(field, "   {Enter}");
    expect(send.disabled).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    await user.type(field, "Post to the changelog instead.  {Enter}");

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(
      { ...source, selected: [2] },
      `My selection for “${FIXTURE_CHOICE.question}”\n\n- Something else: Post to the changelog instead.`
    );

    const [reply, text] = submit.mock.calls[0]!;
    const message = UIMessageSchema.parse({
      id: "reply",
      role: "user",
      parts: [{ type: "text", text }],
      metadata: { genUiChoice: reply },
    }) as UIMessage;
    const row = convertUIMessageToMessage(message, "thread")!;
    const restored = convertMessageToUIMessage(row)!;

    view.unmount();
    const reloaded = render(thread(FIXTURE_CHOICE, [assistant, restored]));

    expect(reloaded.queryByRole("textbox")).toBeNull();
    expect(reloaded.getByRole("status").textContent).toBe(
      `${FIXTURE_CHOICE.question} You chose Post to the changelog instead.`
    );
  });

  test("accepts a custom answer with the full set of listed options", () => {
    submit.mockClear();
    const block = {
      ...FIXTURE_CHOICE_MULTIPLE,
      options: Array.from({ length: 6 }, (_, index) => ({ label: `Action ${index + 1}` })),
    };
    const view = render(thread(block));
    const send = view.getByRole("button", { name: "Submit choice" }) as HTMLButtonElement;

    for (const option of view.getAllByRole("checkbox")) fireEvent.click(option);

    expect(send.disabled).toBe(true);
    fireEvent.change(view.getByRole("textbox", { name: "Your answer" }), {
      target: { value: "Link the related issue." },
    });
    fireEvent.click(send);

    expect(submit).toHaveBeenCalledTimes(1);
    const [reply, text] = submit.mock.calls[0]!;

    expect(reply).toEqual({ ...source, selected: [0, 1, 2, 3, 4, 5, 6] });
    expect(text).toContain("- Action 6\n- Something else: Link the related issue.");

    const message: UIMessage = {
      id: "reply",
      role: "user",
      parts: [{ type: "text", text }],
      metadata: { genUiChoice: reply },
    };

    view.unmount();
    const reloaded = render(thread(block, [offer(block), message]));

    expect(reloaded.getByRole("status").textContent).toBe(
      `${block.question} You chose Action 1, Action 2, Action 3, Action 4, Action 5, Action 6 and Link the related issue.`
    );
  });

  test("uses the model prefix with an inline pill and falls back to the question", () => {
    const question = "I found a few options. Which project should we explore next?";
    const block = { ...FIXTURE_CHOICE, question, summaryPrefix: "Diving deeper into" };
    const reply: UIMessage = {
      id: "reply",
      role: "user",
      parts: [{ type: "text", text: choiceReplyText(block, [1]) }],
      metadata: { genUiChoice: { ...source, selected: [1] } },
    };
    const view = render(thread(block, [offer(block), reply]));
    const status = view.getByRole("status");

    expect(status.textContent).toBe("Diving deeper into Keep the draft");
    expect(status.querySelector(".organic-glass-smoke")?.textContent).toBe("Keep the draft");
    expect(status.querySelector("svg")).toBeNull();
    expect(status.querySelector(".lumen-rim-backlight--on")).toBeTruthy();

    view.unmount();
    const legacy = { ...block, summaryPrefix: undefined };
    const reloaded = render(thread(legacy, [offer(legacy), reply]));

    expect(reloaded.getByRole("status").textContent).toBe(
      "Which project should we explore next? You chose Keep the draft"
    );
  });

  test("retains the full custom answer in an ellipsized Lumen pill", () => {
    const answer = "Review the notes and document every dependency before the handoff. "
      .repeat(8)
      .trim();
    const selected = [FIXTURE_CHOICE.options.length];
    const reply: UIMessage = {
      id: "reply",
      role: "user",
      parts: [{ type: "text", text: choiceReplyText(FIXTURE_CHOICE, selected, answer) }],
      metadata: { genUiChoice: { ...source, selected } },
    };
    const view = render(thread(FIXTURE_CHOICE, [assistant, reply]));
    const pill = view.getByRole("status").querySelector(".composer-tool-chip-active");

    expect(pill?.classList.contains("truncate")).toBe(true);
    expect(pill?.textContent).toBe(answer);
    expect(pill?.getAttribute("title")).toBe(answer);
  });

  test("only suppresses canonical receipts for the active rendered offer", () => {
    const valid: UIMessage = {
      id: "reply",
      role: "user",
      parts: [{ type: "text", text: choiceReplyText(FIXTURE_CHOICE, [1]) }],
      metadata: { genUiChoice: { ...source, selected: [1] } },
    };

    expect(readChoiceThread([assistant, valid]).receiptMessageIds.has(valid.id)).toBe(true);
    expect([
      ...readChoiceThread([assistant, valid, { ...valid, id: "duplicate" }]).receiptMessageIds,
    ]).toEqual([valid.id]);

    const invalidSelection = { ...valid, metadata: { genUiChoice: { ...source, selected: [5] } } };
    const unrelatedText: UIMessage = { ...valid, parts: [{ type: "text", text: "My own reply" }] };
    const blankCustom: UIMessage = {
      ...valid,
      parts: [{ type: "text", text: choiceReplyText(FIXTURE_CHOICE, [2]) }],
      metadata: { genUiChoice: { ...source, selected: [2] } },
    };

    for (const message of [invalidSelection, unrelatedText, blankCustom]) {
      const parsed = readChoiceThread([assistant, message]);

      expect(parsed.receiptMessageIds.size).toBe(0);
      expect(parsed.replies.size).toBe(0);
    }
    expect(readChoiceThread([assistant, unrelatedText, valid]).receiptMessageIds.size).toBe(0);
    expect(
      readChoiceThread([offer({ ...FIXTURE_CHOICE, options: [] }), valid]).receiptMessageIds.size
    ).toBe(0);
  });

  test("suppresses the custom option unless it is allowed", () => {
    const view = render(thread({ ...FIXTURE_CHOICE, allowOther: undefined }));

    expect(view.queryByRole("radio", { name: "Something else" })).toBeNull();
    expect(view.queryByRole("textbox")).toBeNull();
  });

  test("a plain reply leaves the card collapsed", () => {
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

    expect(view.getAllByRole("radio")).toHaveLength(3);
  });

  test("submitting replaces the controls with the selected chip in the live thread", async () => {
    function LiveThread() {
      const [messages, setMessages] = useState([assistant]);

      return (
        <ChoiceProvider
          actions={{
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

    expect((await waitForElement(() => view.queryByRole("status"))).textContent).toBe(
      `${FIXTURE_CHOICE.question} You chose Keep the draft`
    );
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
