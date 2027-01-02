import type { UIMessage } from "ai";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";
import type { ChoiceReply } from "@/lib/chat/gen-ui-choice";

import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";
import { invoke, owner, strataFixture } from "../helpers/strata-toolset";
import { GenUIToolResult } from "@/components/chat/gen-ui/GenUIToolResult";
import { ChoiceProvider } from "@/components/chat/gen-ui/choice-context";
import { convertMessageToUIMessage, convertUIMessageToMessage } from "@/lib/chat/message-transform";
import { createStrataToolset } from "@/lib/llm/strata-toolset";
import { strataAccess } from "@/lib/llm/strata-toolset/access";
import { ChatRequestSchema } from "@/lib/schemas/chat";

afterEach(cleanup);

test("submitting the create card retries the proposed eight sources once in Arcadia", async () => {
  const { deps, chat, pages, writes } = strataFixture();
  const id = crypto.randomUUID();
  const toolName = "create_strata_page";
  const title = "Exhibit catalog";
  const blocks = Array.from({ length: 8 }, (_, i) => ({
    title: "Exhibit " + (i + 1),
    buildPrompt: "  Sketch the floor plan.\n\n    Include lighting.\n",
    deployedUrl: "",
  }));
  const input = { title, blocks };
  const output = await invoke(chat("Here are the exhibits."), toolName, input);

  expect(output).toMatchObject({
    approvalRequired: true,
    choiceLabel: "Create page with all 8 blocks",
  });
  expect(pages.size).toBe(0);
  const block: ChoiceBlock = {
    type: "choice",
    version: 1,
    mode: "single",
    question: "Create the Exhibit catalog in Strata?",
    summaryPrefix: "Approved:",
    options: [{ label: output.choiceLabel, detail: "One source per exhibit." }, { label: "Skip" }],
  };
  const offer: UIMessage = {
    id: "proposal",
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        state: "output-available",
        toolCallId: "write",
        toolName,
        input,
        output,
      },
      {
        type: "tool-render_gen_ui",
        state: "output-available",
        toolCallId: "choice",
        input: { block },
        output: { block },
      },
    ],
  };
  const stored = convertMessageToUIMessage(convertUIMessageToMessage(offer, id)!)!;
  const submit = mock((_reply: ChoiceReply, _text: string) => {});
  const view = render(
    <ChoiceProvider actions={{ submit }} disabled={false} messages={[stored]}>
      <GenUIToolResult messageId={stored.id} output={{ block }} partIndex={1} toolCallId="choice" />
    </ChoiceProvider>
  );

  fireEvent.click(view.getByRole("radio", { name: "Create page with all 8 blocks" }));
  fireEvent.click(view.getByRole("button", { name: "Submit choice" }));
  const [reply, text] = submit.mock.calls[0]!;
  const message = ChatRequestSchema.parse({
    id,
    experience: "arcadia",
    message: {
      id: "reply",
      role: "user",
      parts: [{ type: "text", text }],
      metadata: { genUiChoice: reply },
    },
  }).message as UIMessage;
  const access = strataAccess(message, false, [stored, message]);
  const { tools } = createStrataToolset({ sbUserId: owner, access, deps });
  const result = await invoke(tools, toolName, input);

  expect(result).toMatchObject({ ok: true, receipt: { store: "strata", status: "verified" } });
  expect(result.blockIds).toHaveLength(8);
  expect(result.url).toBe("/sandbox/prototypes/strata/" + result.pageId);
  const read = await invoke(tools, "read_strata_page", { pageId: result.pageId });

  expect(read.blocks).toMatchObject(blocks);
  expect(await invoke(tools, toolName, { title })).toMatchObject({
    ok: true,
    pageId: result.pageId,
  });
  expect(pages.size).toBe(1);
  expect(writes).toHaveLength(1);
});
