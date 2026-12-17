import { afterEach, describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { cleanup } from "@testing-library/react";
import { memo } from "react";

import { render } from "../helpers/render";

import {
  ChoiceProvider,
  type ChoiceInteraction,
  useChoiceInteraction,
  useChoiceReceiptMessageIds,
} from "@/components/chat/gen-ui/choice-context";
import { choiceReplyText } from "@/lib/schemas/gen-ui/choice";
import { FIXTURE_CHOICE } from "@/lib/schemas/gen-ui/fixtures";

afterEach(cleanup);

const source = { messageId: "question", toolCallId: "tool-1" };
const actions = { submit: () => {} };

const offer: UIMessage = {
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

const reply: UIMessage = {
  id: "reply",
  role: "user",
  parts: [{ type: "text", text: choiceReplyText(FIXTURE_CHOICE, [1]) }],
  metadata: { genUiChoice: { ...source, selected: [1] } },
};

function streaming(text: string): UIMessage {
  return { id: "answer", role: "assistant", parts: [{ type: "text", text, state: "streaming" }] };
}

/** What a streaming SDK hands over: a fresh array of cloned messages for every chunk. */
function chunk(messages: readonly UIMessage[]): UIMessage[] {
  return structuredClone([...messages]);
}

const probe = {
  renders: 0,
  interaction: undefined as ChoiceInteraction | undefined,
  receipts: new Set<string>(),
};

// No props: it can only re-render when the choice context changes.
const Probe = memo(function Probe() {
  probe.renders += 1;
  probe.interaction = useChoiceInteraction(source);
  probe.receipts = new Set(useChoiceReceiptMessageIds());

  return null;
});

function tree(messages: readonly UIMessage[], disabled = false) {
  return (
    <ChoiceProvider actions={actions} disabled={disabled} messages={messages}>
      <Probe />
    </ChoiceProvider>
  );
}

describe("ChoiceProvider render stability", () => {
  test("an open choice in an old message does not re-render for each streamed chunk", () => {
    probe.renders = 0;
    const view = render(tree([offer, streaming("")]));
    const first = probe.renders;

    for (let i = 1; i <= 10; i += 1) {
      view.rerender(tree(chunk([offer, streaming("x".repeat(i))])));
    }

    expect(first).toBe(1);
    expect(probe.renders).toBe(first);
    expect(probe.interaction?.state).toBe("open");
  });

  test("an answered choice does not re-render for each streamed chunk", () => {
    probe.renders = 0;
    const view = render(tree([offer, reply, streaming("")]));
    const first = probe.renders;

    for (let i = 1; i <= 10; i += 1) {
      view.rerender(tree(chunk([offer, reply, streaming("x".repeat(i))])));
    }

    expect(probe.renders).toBe(first);
    expect(probe.interaction).toMatchObject({ state: "closed", selected: [1] });
    expect([...probe.receipts]).toEqual(["reply"]);
  });

  test("the card closes with the selection once the reply arrives", () => {
    probe.renders = 0;
    const view = render(tree([offer, streaming("")]));

    expect(probe.interaction?.state).toBe("open");
    view.rerender(tree(chunk([offer, streaming("still going")])));
    view.rerender(tree(chunk([offer, reply, streaming("")])));

    expect(probe.interaction).toMatchObject({ state: "closed", selected: [1] });
    expect([...probe.receipts]).toEqual(["reply"]);
  });

  test("a changed selection or disabled flag still updates", () => {
    const view = render(tree([offer, reply, streaming("")]));

    expect(probe.interaction).toMatchObject({ state: "closed", selected: [1] });

    // A reply that selects something else is a different thread, not a reused one.
    const other: UIMessage = {
      ...reply,
      parts: [{ type: "text", text: choiceReplyText(FIXTURE_CHOICE, [0]) }],
      metadata: { genUiChoice: { ...source, selected: [0] } },
    };

    view.rerender(tree(chunk([offer, other, streaming("")])));
    expect(probe.interaction).toMatchObject({ state: "closed", selected: [0] });

    view.rerender(tree(chunk([offer, streaming("")]), true));
    expect(probe.interaction).toMatchObject({ state: "open", disabled: true });
  });
});
