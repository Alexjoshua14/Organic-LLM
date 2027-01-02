import type { UIMessage } from "ai";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";

import { describe, expect, test } from "bun:test";

import { invoke, owner, strataFixture } from "../helpers/strata-toolset";
import { createStrataToolset } from "@/lib/llm/strata-toolset";
import { permissionCommand, strataAccess } from "@/lib/llm/strata-toolset/access";
import { choiceReplyText } from "@/lib/schemas/gen-ui/choice";

const create = "create_strata_page";
const append = "append_strata_block";
const update = "update_strata_block";
const title = "Field guide";
const seed = { title, blocks: [{ title: "North", body: "Sketches" }] };
const source = { messageId: "assistant", toolCallId: "card" };

function card(
  toolName = create,
  input: unknown = seed,
  label = "Create page with 1 block",
  selected = [0]
) {
  const block: ChoiceBlock = {
    type: "choice",
    version: 1,
    question: "Create a Strata page?",
    summaryPrefix: "Approved:",
    mode: selected.length > 1 ? "multiple" : "single",
    options: [{ label }, { label: "Skip", detail: "Create page with 1 block" }],
    allowOther: true,
  };
  const assistant: UIMessage = {
    id: source.messageId,
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        toolName,
        state: "output-available",
        toolCallId: "proposal",
        input,
        output: { ok: false, approvalRequired: true },
      },
      {
        type: "dynamic-tool",
        toolName: "render_gen_ui",
        state: "output-available",
        toolCallId: source.toolCallId,
        input: { block },
        output: { block },
      },
    ],
  };
  const user: UIMessage = {
    id: "reply",
    role: "user",
    parts: [{ type: "text", text: choiceReplyText(block, selected, "Create page with 1 block") }],
    metadata: { genUiChoice: { ...source, selected } },
  };

  return { assistant, user };
}

describe("Strata choice consent", () => {
  test("a decline, custom reply or mixed selection cannot use a standing grant", async () => {
    const { deps, seed: page, writes } = strataFixture();
    const pageId = page(title).page.id;

    await deps.setPermission(owner, pageId, true);
    for (const selected of [[1], [0, 1], [2]]) {
      const { assistant, user } = card(
        append,
        { pageId, revision: 0, block: seed.blocks[0] },
        "Append Strata block",
        selected
      );
      const access = strataAccess(user, false, [assistant, user]);
      const { tools } = createStrataToolset({ sbUserId: owner, access, deps });

      expect(Object.keys(tools).sort()).toEqual(["read_strata_page", "search_strata_pages"]);
    }
    expect(await deps.permission(owner, pageId)).toBe(true);
    expect(writes).toHaveLength(0);
  });

  test("the current user must submit the exact active choice with one prior blocked write", () => {
    const { assistant, user } = card();
    const [write, choice] = assistant.parts;
    const read = { kind: "read" } as const;

    const update: UIMessage = {
      id: "report",
      role: "assistant",
      parts: [{ type: "text", text: "The background task finished." }],
    };

    expect(strataAccess(user, false, [assistant, user, user]).kind).toBe("choice");
    expect(strataAccess(user, false, [assistant, update, user]).kind).toBe("choice");
    expect(strataAccess(user, true, [assistant, user])).toEqual(read);
    expect(strataAccess(user, false, [assistant, { ...user, id: "prior" }, user])).toEqual(read);
    expect(strataAccess(user, false, [assistant, { ...assistant, id: "newer" }, user])).toEqual(
      read
    );
    expect(strataAccess(user, false, [])).toEqual(read);
    expect(strataAccess({ ...user, metadata: undefined }, false, [assistant])).toEqual(read);
    expect(strataAccess({ ...user, role: "system" }, false, [assistant])).toEqual(read);
    for (const parts of [[choice!], [choice!, write!], [write!, write!, choice!]]) {
      expect(strataAccess(user, false, [{ ...assistant, parts }])).toEqual(read);
    }
    for (const override of [
      { messageId: "other" },
      { toolCallId: "other" },
      { selected: [1] },
      { selected: [8] },
    ]) {
      const metadata = { genUiChoice: { ...source, selected: [0], ...override } };

      expect(strataAccess({ ...user, metadata }, false, [assistant])).toEqual(read);
    }
    const parts: UIMessage["parts"] = [{ type: "text", text: "Create page with 1 block" }];

    expect(strataAccess({ ...user, parts }, false, [assistant])).toEqual(read);
    for (const invalid of [
      card(create, seed, "Create page with all 8 blocks"),
      card(create, seed, "Update Strata block"),
      card(create, seed, "Yes"),
      card(create, { ...seed, approved: true }),
      card("other_tool"),
    ]) {
      expect(strataAccess(invalid.user, false, [invalid.assistant])).toEqual(read);
    }
  });

  test("a create consent binds the title, sources and retry key and only copies the originating prompt", async () => {
    const { deps, pages, writes, grants } = strataFixture();
    const buildPrompt = "  A diagram.\n\n    All paths.\n";
    const request: UIMessage = {
      id: "original",
      role: "user",
      parts: [{ type: "text", text: `Notes <build_prompt>${buildPrompt}</build_prompt>` }],
    };
    const input = {
      title,
      blocks: [{ title: "Map", buildPromptFromMessage: true }],
      idempotencyKey: "map",
    };
    const { assistant, user } = card(create, input);
    const access = strataAccess(user, false, [request, assistant, user]);
    const { tools, instructions } = createStrataToolset({ sbUserId: owner, access, deps });

    expect(instructions).toContain("just the original title");
    expect(tools[append]).toBeUndefined();
    expect(tools[update]).toBeUndefined();
    expect(await permissionCommand(access, owner, deps)).toBeNull();
    for (const change of [
      { title: "Other" },
      { ...input, blocks: [] },
      { ...input, idempotencyKey: "other" },
      seed,
    ]) {
      expect((await invoke(tools, create, change)).approvalRequired).toBe(true);
    }
    expect(pages.size).toBe(0);
    const result = await invoke(tools, create, { title });
    const read = await invoke(tools, "read_strata_page", { pageId: result.pageId });

    expect(read.blocks).toMatchObject([{ title: "Map", buildPrompt }]);
    for (const retry of [
      input,
      { title, idempotencyKey: "map" },
      { title, blocks: input.blocks },
    ]) {
      expect((await invoke(tools, create, retry)).pageId).toBe(result.pageId);
    }
    expect(pages.size).toBe(1);
    expect(writes).toHaveLength(1);
    expect(grants.size).toBe(0);
  });

  test("append and update approvals cannot change target, contents or revision", async () => {
    const { deps, chat, seed: page, writes } = strataFixture();
    const pageId = page(title).page.id;
    const other = page("Another").page.id;
    const args = { pageId, revision: 0, block: seed.blocks[0] };
    const unapproved = chat("Here are some notes.");

    async function approve(name: string, input: object) {
      const result = await invoke(unapproved, name, input);
      const { assistant, user } = card(name, input, result.choiceLabel);
      const access = strataAccess(user, false, [assistant, user]);

      return createStrataToolset({ sbUserId: owner, access, deps }).tools;
    }

    const appendTools = await approve(append, args);

    expect((await invoke(appendTools, append, { ...args, pageId: other })).approvalRequired).toBe(
      true
    );
    const { blockId, revision } = await invoke(appendTools, append, args);
    const edit = { pageId, revision, blockId, patch: { body: "Updated sketches" } };
    const updateTools = await approve(update, edit);

    for (const change of [
      { revision: 2 },
      { blockId: crypto.randomUUID() },
      { patch: { title: "Other" } },
    ]) {
      expect((await invoke(updateTools, update, { ...edit, ...change })).approvalRequired).toBe(
        true
      );
    }
    expect((await invoke(updateTools, update, edit)).receipt.status).toBe("verified");
    expect((await invoke(updateTools, update, edit)).conflict).toBe(true);
    expect(writes).toHaveLength(2);
  });
});
