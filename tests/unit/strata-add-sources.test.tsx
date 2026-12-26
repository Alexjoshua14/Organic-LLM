import type { StrataPageWithSections, StrataTextSourceNode } from "@/lib/schemas/strata";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { AppRouterProvider } from "../helpers/app-router";
import { installMarkdownEditorDom, noteEditor, typeInEditor } from "../helpers/markdown-editor";
import { render } from "../helpers/render";

import { StrataShell } from "@/app/sandbox/prototypes/strata/_components/StrataShell";
import * as actions from "@/app/sandbox/prototypes/strata/actions";
import { buildDefaultStrataSections } from "@/lib/schemas/strata";
import { newSource } from "@/lib/strata/editor-sources";
import { buildCorpusFromTextSources } from "@/lib/strata/text-sources";

const session = {} as StrataPageAssistantSession;
const note = () => newSource("user_text", "Tide log", "Sheltered pool, 14 degrees.");

const GENERATED = {
  refinedTitle: "Tides",
  refinedText: "A refined draft.",
  elaborated: "A synthesis.",
};

// A spy, not a module mock: Bun keeps module mocks for the files that run after this one.
let save: { mockRestore(): void };
let restore: () => void;

beforeEach(() => {
  restore = installMarkdownEditorDom();
  save = spyOn(actions, "saveStrataChangesAction").mockResolvedValue(undefined);
});
afterEach(() => {
  // Leaving the page saves, so the stub has to outlast it.
  cleanup();
  restore();
  save.mockRestore();
});

function open(
  nodes: StrataTextSourceNode[],
  { refined = "", synthesis = "", local = false, legacy = "" } = {}
) {
  const sections = buildDefaultStrataSections();

  sections.raw_text = {
    ...sections.raw_text,
    content: legacy || buildCorpusFromTextSources(nodes),
    contentJson: nodes.length ? { textSources: nodes } : null,
  };
  sections.refined_text = { ...sections.refined_text, content: refined };
  sections.elaborated = { ...sections.elaborated, content: synthesis };
  const view = render(
    <StrataShell
      assistantSession={session}
      dbAvailable={false}
      initialData={
        {
          page: {
            id: "00000000-0000-4000-8000-000000000099",
            owner_id: "owner",
            title: "Tides",
            updated_at: "2026-12-23T00:00:00.000Z",
          },
          sections,
        } as StrataPageWithSections
      }
      initialLocalOnly={local}
      onRegisterComposerPersist={() => {}}
      onStorageModeChange={() => {}}
    />,
    { wrapper: AppRouterProvider }
  );
  const nav = (name: string) =>
    act(async () => {
      fireEvent.click(
        [...view.getByRole("navigation", { name: "Page views" }).querySelectorAll("button")].find(
          (button) => button.getAttribute("aria-label") === name
        )!
      );
    });

  return {
    view,
    nav,
    add: async () => {
      // The first test loads the view's code, which is slow on a busy machine.
      const button = await view.findByRole("button", { name: "Add sources" }, { timeout: 10_000 });

      button.focus();
      fireEvent.click(button);
    },
    /** In Sources, on an empty source, with focus on the chosen type and no dialog. */
    landed: async (type = "Note") => {
      const chooser = await view.findByRole("group", { name: "Source type" });
      const chosen = [...chooser.querySelectorAll("button")].find(
        (button) => button.getAttribute("aria-label") === type
      );

      await waitFor(() => expect(document.activeElement).toBe(chosen!));
      expect(chosen!.getAttribute("aria-pressed")).toBe("true");
      expect(
        view
          .getByRole("navigation", { name: "Page views" })
          .querySelector("[aria-pressed=true]")!
          .getAttribute("aria-label")
      ).toBe("Sources");
      expect(view.queryByRole("dialog")).toBeNull();
    },
    /** The list and the compact header both show the count. */
    count: () => view.getByRole("heading", { name: /^Sources/ }).textContent,
  };
}

describe("Add sources opens the Sources view in place", () => {
  const from = {
    Refined: { empty: {}, filled: { refined: "A refined draft." } },
    Synthesis: { empty: {}, filled: { synthesis: "A synthesis." } },
  } as const;

  for (const [name, states] of Object.entries(from))
    for (const [state, content] of Object.entries(states))
      for (const sources of [0, 1])
        test(`from ${state} ${name} with ${sources} sources`, async () => {
          const { nav, add, landed, count } = open(sources ? [note()] : [], content);

          await nav(name);
          await add();
          await landed();
          // Opening an empty source saves nothing.
          expect(count()).toBe(`Sources ${sources}`);
        }, 20_000);

  test("the source you were editing keeps its text and stays one click away", async () => {
    const { view, nav, add, landed } = open([note()]);

    typeInEditor(await noteEditor(view), " Windy.", "end");
    await nav("Refined");
    await add();
    await landed();
    fireEvent.click(view.getByRole("button", { name: /^Tide log/ }));
    expect((await noteEditor(view)).getText()).toBe("Sheltered pool, 14 degrees. Windy.");
  }, 20_000);

  test("an unfinished import survives the other views, then is spent once added", async () => {
    const { view, nav, add, landed, count } = open([]);

    fireEvent.click(view.getByRole("button", { name: "Paste" }));
    fireEvent.change(view.getByLabelText("Pasted text"), { target: { value: "A long passage" } });
    for (const other of ["Refined", "Synthesis"]) {
      await nav(other);
      await add();
      await landed("Paste");
      expect((view.getByLabelText("Pasted text") as HTMLTextAreaElement).value).toBe(
        "A long passage"
      );
    }
    fireEvent.click(view.getByRole("button", { name: "Add as source" }));
    expect(count()).toBe("Sources 1");
    await nav("Refined");
    await add();
    await landed("Note");
    fireEvent.click(view.getByRole("button", { name: "Paste" }));
    expect((view.getByLabelText("Pasted text") as HTMLTextAreaElement).value).toBe("");
  }, 20_000);

  test("clearing a note to rewrite it keeps its editor, even with an unfinished import", async () => {
    const { view, nav } = open([note()]);

    fireEvent.click(view.getAllByRole("button", { name: "New source" })[0]!);
    fireEvent.click(view.getByRole("button", { name: "Paste" }));
    fireEvent.change(view.getByLabelText("Pasted text"), { target: { value: "Unfinished" } });
    // The page views bring the empty source and its passage back too.
    await nav("Synthesis");
    await nav("Sources");
    expect((view.getByLabelText("Pasted text") as HTMLTextAreaElement).value).toBe("Unfinished");
    fireEvent.click(view.getByRole("button", { name: /^Tide log/ }));
    await nav("Synthesis");
    await nav("Sources");
    const editor = await noteEditor(view);
    const text = editor.view.dom;

    act(() => text.focus());
    act(() => void editor.commands.clearContent(true));
    expect(document.activeElement).toBe(text);
    expect(view.queryByLabelText("Pasted text")).toBeNull();
  }, 20_000);

  test("importing a file doesn't use up an unfinished passage", async () => {
    const { view, nav, add, landed, count } = open([]);

    fireEvent.click(view.getByRole("button", { name: "Paste" }));
    fireEvent.change(view.getByLabelText("Pasted text"), { target: { value: "Unfinished" } });
    fireEvent.click(view.getByRole("button", { name: "Files" }));
    fireEvent.change(view.getByLabelText("Choose files"), {
      target: { files: [new File(["Noon: 16 degrees."], "noon.txt")] },
    });
    await waitFor(() => expect(count()).toBe("Sources 1"));
    await nav("Refined");
    await add();
    await landed("Paste");
    expect((view.getByLabelText("Pasted text") as HTMLTextAreaElement).value).toBe("Unfinished");
  }, 20_000);

  test("focus lands on the selected type after leaving a blank import", async () => {
    const { view, nav, add, landed } = open([]);

    fireEvent.click(view.getByRole("button", { name: "Files" }));
    await nav("Refined");
    await add();
    await landed("Note");
  }, 20_000);

  test("a generation that finishes meanwhile doesn't move you out of Sources", async () => {
    const realFetch = globalThis.fetch;
    let finish = (_: Response) => {};

    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => (finish = resolve))) as unknown as typeof fetch;
    try {
      const { view, nav, add, landed } = open([note()]);

      await nav("Refined");
      fireEvent.click(view.getByRole("button", { name: "Generate" }));
      await add();
      await landed();
      await act(async () => finish(Response.json(GENERATED)));
      await view.findByText("Synthesis ready.");
      await landed();
    } finally {
      globalThis.fetch = realFetch;
    }
  }, 20_000);

  test("it runs once: coming back through the page views doesn't start another source", async () => {
    const { view, nav, add, landed } = open([note()]);

    await nav("Refined");
    await add();
    await landed();
    fireEvent.click(view.getByRole("button", { name: /^Tide log/ }));
    await nav("Synthesis");
    await nav("Sources");
    expect(view.queryByRole("group", { name: "Source type" })).toBeNull();
    expect((await noteEditor(view)).getText()).toBe("Sheltered pool, 14 degrees.");
  }, 20_000);

  test("a page from before sources had ids shows its text again after another view", async () => {
    const { view, nav, add, landed } = open([], { legacy: "Kelp on the north rocks." });
    const [card] = view.getAllByRole("button", { name: /Kelp on the north rocks/ });

    fireEvent.click(card!);
    await nav("Synthesis");
    await nav("Sources");
    expect((await noteEditor(view)).getText()).toBe("Kelp on the north rocks.");

    // Adding a source there still opens an empty one.
    await nav("Synthesis");
    await add();
    await landed();
  }, 20_000);

  test("Compare already shows the sources, so it has no second way in", async () => {
    const { view, nav } = open([note()], { refined: "A refined draft." });

    await nav("Compare");
    await view.findByRole("region", { name: "Refined draft" });
    expect(view.queryByRole("button", { name: "Add sources" })).toBeNull();
  }, 20_000);

  test("a page's text still arrives after moving to another view", async () => {
    const realFetch = globalThis.fetch;
    const url = "https://journal.example.com/1";
    let finish = (_: Response) => {};

    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => (finish = resolve))) as unknown as typeof fetch;
    try {
      const { view, nav } = open([
        { ...newSource("web_query", "Moons", `Source URL: ${url}`), meta: { url } },
      ]);

      expect(view.queryByRole("button", { name: "Generate" })).toBeNull();
      fireEvent.click(view.getByRole("button", { name: "Extract text" }));
      await nav("Synthesis");
      await act(async () =>
        finish(
          Response.json({ node: { ...newSource("url", "", "A salty ocean."), meta: { url } } })
        )
      );
      expect(view.getByRole("button", { name: "Generate" })).toBeTruthy();
      await nav("Sources");
      expect((await noteEditor(view)).getText()).toContain("A salty ocean.");
      expect(view.getByText("Text extracted")).toBeTruthy();
    } finally {
      globalThis.fetch = realFetch;
    }
  }, 20_000);
});
