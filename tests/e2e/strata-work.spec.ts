import { readFileSync } from "node:fs";
import type { WorkRequest, WorkResponse } from "../../lib/strata/work/assistance";
import type { StrataChanges } from "../../lib/strata/save-queue";
import { buildStrataPageDefaults } from "../../lib/schemas/strata";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { buildComponentPage } from "../fixtures/component-browser";

let open: ReturnType<typeof buildComponentPage>;
test.beforeAll(() => {
  open = buildComponentPage("tests/fixtures/strata-work-harness.tsx");
});
test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const click = (page: Page, name: string) => button(page, name).click({ timeout: 10000 });
const fill = (page: Page, name: string, value: string) =>
  page.getByLabel(name, { exact: true }).fill(value);
async function snap(page: Page, name: string) {
  if (process.env.STRATA_WORK_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.STRATA_WORK_SCREENSHOTS, name + ".png"),
      animations: "disabled",
    });
}
async function create(page: Page, title: string) {
  await fill(page, "Page title", title);
  await click(page, "New local page");
  await expect(button(page, "Work")).toBeVisible();
}

test("start, leave and resume a cooking session, then fork an earlier recipe", async ({ page }) => {
  await open(page, false, "");
  await create(page, "Lunch experiments");
  await snap(page, "sources");
  await click(page, "Paste");
  await fill(
    page,
    "Pasted text",
    "Stock notes\nSteep three slices of ginger in stock for five minutes."
  );
  await click(page, "Add as source");
  await click(page, "Work");
  await expect(page.getByText("What would you like to try?")).toBeVisible();
  await snap(page, "start");
  await page.getByRole("button", { name: /Start a recipe/ }).click();
  await page.getByRole("checkbox", { name: "Link Stock notes" }).check();
  await fill(page, "Recipe name", "Ginger broth");
  await fill(page, "Ingredient 1", "Ginger");
  await fill(page, "Quantity 1", "3");
  await fill(page, "Unit 1", "slices");
  await click(page, "Add ingredient");
  await fill(page, "Ingredient 2", "Stock");
  await fill(page, "Step 1", "Steep for 5 minutes.");
  await click(page, "Add step");
  await fill(page, "Step 2", "Taste the broth.");
  await click(page, "Keep version 1");
  await click(page, "Cook this version");
  await page.getByRole("checkbox", { name: /Ginger/ }).check();
  await expect(page.getByLabel("Minutes")).toHaveValue("5");
  await click(page, "Start timer");
  await click(page, "Next step");
  await fill(page, "Notes for this cook", "Too salty");
  await snap(page, "cook");
  await page.getByRole("link", { name: "Strata", exact: true }).click();
  await click(page, "Work on this device");
  await expect(page.getByText("Resume cooking · Step 2 of 2 · Ginger broth")).toBeVisible();
  await page.getByRole("searchbox", { name: "Find a page" }).fill("Ginger broth");
  await snap(page, "library");
  await page.getByRole("link", { name: /Lunch experiments/ }).click();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Ginger/ })).toBeChecked();
  await expect(page.getByLabel("Notes for this cook")).toHaveValue("Too salty");
  await click(page, "Pause");
  await click(page, "Edit a copy");
  await fill(page, "Ingredient 2", "Unsalted stock");
  await click(page, "Keep version 2");
  await click(page, "Resume cooking");
  await expect(page.getByText("Stock", { exact: true })).toBeVisible();
  await click(page, "Finish cooking");
  await click(page, "Keep cook");
  await click(page, "History");
  await expect(page.getByText("Too salty")).toBeVisible();
  await click(page, "Save now");
  await expect(page.getByText("Saved on device")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Too salty");
  await page.reload();
  await expect(page.getByText("Unsalted stock", { exact: true })).toBeVisible();
  await click(page, "History");
  await page.getByRole("button", { name: /Version 1 · Ginger/ }).click();
  await click(page, "Edit a copy");
  await expect(page.getByLabel("Ingredient 2", { exact: true })).toHaveValue("Stock");
  await expect(page.getByRole("checkbox", { name: "Link Stock notes" })).toBeChecked();
});

test("play on a phone without saving, then keep a color study and reopen it", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, true, "");
  await create(page, "Afterimages");
  await click(page, "Work");
  await page.getByRole("button", { name: /Play with color/ }).click();
  await click(page, "Join centers");
  await expect(page.getByText(/One continuous color/)).toBeVisible();
  await click(page, "Leave without saving");
  await page.reload();
  await expect(button(page, "Sources")).toHaveAttribute("aria-pressed", "true");
  await click(page, "Work");
  await page.getByRole("button", { name: /Play with color/ }).click();
  await click(page, "Surprise me");
  const center = await page.getByLabel("Center", { exact: true }).inputValue();
  await click(page, "Swap grounds");
  await expect(page.getByLabel("Center", { exact: true })).toHaveValue(center);
  await snap(page, "study");
  await click(page, "Make a draft");
  await fill(page, "Studio notes", "The left one feels warmer.");
  await click(page, "Keep version 1");
  await click(page, "Save now");
  await expect(page.getByText("Saved on device")).toBeVisible();
  await page.reload();
  await expect(page.getByText("The left one feels warmer.")).toBeVisible();
  await click(page, "Join centers");
  await expect(page.getByText(/One continuous color/)).toContainText(center);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375);
});

test("opening the saved conversation fragment lands on the source reply in a long thread", async ({
  page,
}) => {
  await open(page, false, "#message-reply-4");
  await expect(page.locator("#message-reply-4")).toBeInViewport();
  await expect(page.locator("#message-reply-23")).not.toBeInViewport();
  await page.locator("#message-reply-23").scrollIntoViewIfNeeded();
  await expect(page.locator("#message-reply-23")).toBeInViewport();
});

test("bring one recipe from a chat, then add a chosen branch excerpt and link to the same page", async ({
  page,
}) => {
  await open(page, false, "#/chat");
  await page.locator("[data-message-actions]").hover();
  await click(page, "Bring to Strata");
  await page.getByRole("combobox").first().selectOption("0");
  await expect(page.getByRole("textbox", { name: "Recipe card to copy" })).not.toHaveValue(
    /outside/
  );
  await expect(page.getByRole("textbox", { name: "Recipe card to copy" })).not.toHaveValue(
    /not-selected/
  );
  await page.getByLabel("Destination").selectOption("device");
  await fill(page, "Page title", "Noodle night");
  await click(page, "Save and open");
  await expect(page.getByLabel("Recipe name")).toHaveValue("Sunset noodles");
  await expect(page.getByLabel("Quantity 1")).toHaveValue("80");
  await click(page, "Keep version 1");
  await page.getByRole("link", { name: "Strata", exact: true }).click();
  await page.evaluate(() => (location.hash = "/rabbit"));
  await click(page, "Bring to Strata");
  await page
    .getByRole("textbox", { name: "Edit or shorten this excerpt" })
    .fill("Try two stocks side by side.");
  await page.getByText(/Include source links/).click();
  await page.getByRole("checkbox", { name: /Field guide/ }).check();
  await page.getByLabel("Destination").selectOption({ label: "Noodle night · On device" });
  await snap(page, "handoff");
  await click(page, "Save and open");
  await expect(page.getByText("Page material · 2")).toBeVisible();
  await page.reload();
  await page.getByText("Broth alternatives").click();
  await expect(page.getByText("Try two stocks side by side.")).toBeVisible();
  await expect(page.getByText(/Another sentence/)).toHaveCount(0);
  await expect(page.getByText("Other source")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Field guide" })).toHaveAttribute(
    "href",
    "https://example.org/stock"
  );
  await expect(page.getByRole("link", { name: /Open branch/ })).toHaveAttribute(
    "href",
    "/rabbitholes?sessionId=session-3&nodeId=node-2"
  );
  await expect(page.getByText(/outside the selected card/)).toHaveCount(0);
  await click(page, "Cook this version");
  await expect(page.getByText("Boil for 3 minutes.", { exact: true })).toBeVisible();
});

test("CoreInput shares only approved text, rejects a late preview, and waits for an explicit edit", async ({
  page,
}) => {
  await open(page, false, "#/synced");
  const bodies: Record<string, unknown>[] = [];
  const response = {
    proposal: {
      response: "Try the reversed pair.",
      unresolved: ["Which side feels warmer?"],
      evidence: [{ passage: 1, quote: "Keep the center unchanged.", note: "Keep that constant." }],
      note: null,
      recipe: null,
      study: {
        title: "After rain",
        left: "#114422",
        center: "#443311",
        right: "#335588",
        size: 32,
        notes: "",
      },
    },
    calls: [
      {
        role: "lead",
        model: "synthetic",
        inputTokens: 10,
        outputTokens: 4,
        costUsd: null,
        basis: "unavailable",
        elapsedMs: 10,
        ok: true,
      },
    ],
    warnings: [],
    readings: [],
    reader: null,
    elapsedMs: 20,
  };
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/prototypes/strata/work", async (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) await first;
    await route.fulfill({ json: response }).catch(() => {});
  });
  await click(page, "Ask Organic");
  await page.getByRole("checkbox", { name: /Field study/ }).check();
  await page.getByRole("textbox", { name: /Shared excerpt/ }).fill("Keep the center unchanged.");
  await page.getByRole("checkbox", { name: /Second reading/ }).check();
  await page.getByRole("combobox", { name: /How to read/ }).selectOption("parallel");
  const composer = page.getByRole("textbox", { name: "Message Organic" });
  await composer.fill("Can we swap them?");
  await snap(page, "disclosure");
  await click(page, "Send message");
  await expect.poll(() => bodies.length).toBe(1);
  await click(page, "Stop");
  release();
  await expect(page.getByRole("alert")).toContainText("Stopped");
  await expect(page.getByText("Try the reversed pair.")).toHaveCount(0);
  const wire = JSON.stringify(bodies[0]);
  for (const text of [
    "private introduction",
    "Not for the model",
    "Local preference",
    "Sketchbook",
    "Field study",
  ])
    expect(wire).not.toContain(text);
  expect(bodies[0]).toMatchObject({
    route: "parallel",
    prompt: "Can we swap them?",
    passages: [
      { kind: "note", text: "Keep the center unchanged." },
      { kind: "note", text: "Flip the grounds." },
    ],
  });
  await composer.fill("Try a color study");
  await click(page, "Send message");
  await expect(page.getByText("Try the reversed pair.")).toBeVisible();
  await click(page, "Edit preview");
  await fill(page, "Study name", "Warm rain");
  await click(page, "Use as draft");
  await expect(page.getByLabel("Study name")).toHaveValue("Warm rain");
  await expect(page.getByRole("checkbox", { name: "Link Field study" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Link Unshared note" })).not.toBeChecked();
  await click(page, "Keep version 1");
  await expect(page.getByRole("heading", { name: /Version 1 · Warm rain/ })).toBeVisible();
  await click(page, "Save now");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

async function servePage(page: Page) {
  const stored = buildStrataPageDefaults(
    "00000000-0000-4000-8000-000000000008",
    "",
    "00000000-0000-4000-8000-000000000001"
  );
  stored.page.revision = 0;
  // A revision-checking transport stands in for the two server actions. The queue,
  // encrypted device backup, fresh-page comparison and all UI code are real.
  await page.route("**/fixture/page", async (route) => {
    const req = route.request();
    if (req.method() === "PUT") stored.page.title = req.postDataJSON().title;
    if (req.method() !== "POST") return route.fulfill({ json: stored });
    const changes = req.postDataJSON() as StrataChanges;
    expect(changes.pageId).toBe(stored.page.id);
    expect(changes.baseRevision).toBe(stored.page.revision);
    for (const section of changes.sections) stored.sections[section.key] = section;
    const revision = (stored.page.revision ?? 0) + 1;
    stored.page.revision = revision;
    return route.fulfill({ json: { conflict: false, revision } });
  });
  return stored;
}

type Recording = {
  query: string;
  results: Array<{ title: string; url: string; snippet: string }>;
  hit: number;
  body: string;
  request: WorkRequest;
  response: WorkResponse;
};

test("search the web, choose one passage, edit the resulting recipe and reopen mid-cook", async ({
  page,
}) => {
  const recording: Recording | undefined = process.env.STRATA_WORK_RESEARCH
    ? JSON.parse(readFileSync(process.env.STRATA_WORK_RESEARCH, "utf8"))
    : undefined;
  const query = recording?.query ?? "broth ideas";
  const results = recording?.results ?? [
    { title: "Making stock", url: "https://example.org/stock", snippet: "Short preview" },
    { title: "Skip me", url: "https://example.org/skipped", snippet: "Unselected result" },
  ];
  const index = recording?.hit ?? 0;
  const hit = results[index]!;
  const body =
    recording?.body ?? "Keep this introduction private. Steep the ginger. A long epilogue.";
  const passage = recording?.request.passages[0]!.text ?? "Steep the ginger.";
  const prompt = recording?.request.prompt ?? "Turn the method into a recipe for two.";
  const requests: WorkRequest[] = [];
  const reads: string[] = [];
  await open(page, false, "");
  const stored = await servePage(page);
  await page.route("**/api/prototypes/strata/ingest", (route) => {
    const request = route.request().postDataJSON();
    if (request.op === "search") {
      expect(request.query).toBe(query);
      return route.fulfill({ json: { ok: true, op: "search", results } });
    }
    expect(request.op).toBe("url_commit");
    reads.push(request.url);
    return route.fulfill({
      json: {
        node: {
          id: "00000000-0000-4000-8000-000000000099",
          kind: "url",
          title: hit.title,
          body,
          createdAt: "2026-01-01",
          meta: { url: hit.url },
        },
      },
    });
  });
  await page.route("**/api/prototypes/strata/work", (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({
      json: recording?.response ?? {
        proposal: {
          response: "Here’s a simple method.",
          note: null,
          study: null,
          unresolved: [],
          recipe: {
            title: "Ginger broth",
            servings: "2",
            duration: "",
            notes: "",
            ingredients: [{ name: "Ginger", quantity: "3", unit: "slices", note: "" }],
            steps: ["Warm water.", "Steep the ginger."],
          },
          evidence: [{ passage: 1, quote: passage, note: "Source method" }],
        },
        calls: [],
        readings: [],
        reader: null,
        warnings: [],
        elapsedMs: 20,
      },
    });
  });
  await page.evaluate((id) => (location.hash = "/sandbox/prototypes/strata/" + id), stored.page.id);
  await click(page, "Work");
  await fill(page, "For this page only", "Keep this private");
  await click(page, "Add sources");
  await click(page, "Web");
  await fill(page, "Search the web", query);
  await click(page, "Search");
  await button(page, "Add to sources").nth(index).click();
  await expect(page.getByText("Text extracted", { exact: true })).toBeVisible();
  expect(reads).toEqual([hit.url]);
  await click(page, "Work");
  await click(page, "Ask Organic");
  await page.getByRole("checkbox", { name: /Web page/ }).check();
  await page.getByRole("textbox", { name: /Shared excerpt/ }).fill(passage);
  await page.getByRole("textbox", { name: "Message Organic" }).fill(prompt);
  await click(page, "Send message");
  await expect(button(page, "Use as draft")).toBeVisible();
  expect(requests).toEqual([
    {
      pageId: stored.page.id,
      modelId: recording?.request.modelId ?? "openai/gpt-6.2-sol",
      effort: "low",
      route: "single",
      freshReader: false,
      prompt,
      passages: [{ kind: "web", text: passage }],
    },
  ]);
  await click(page, "Use as draft");
  await expect(page.getByLabel("Recipe name")).toHaveValue(
    recording?.response.proposal.recipe?.title ?? "Ginger broth"
  );
  await fill(page, "Recipe name", "Weekend stock");
  await click(page, "Keep version 1");
  await click(page, "Cook this version");
  await click(page, "Next step");
  await fill(page, "Notes for this cook", "Compare the next pot.");
  await click(page, "Save now");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Step 2 of/)).toBeVisible();
  await expect(page.getByLabel("Notes for this cook")).toHaveValue("Compare the next pot.");
  await click(page, "Latest");
  await expect(page.getByRole("heading", { name: /Version 1 · Weekend stock/ })).toBeVisible();
  await expect(
    page.getByText(recording?.response.proposal.evidence[0]!.note ?? "Source method", {
      exact: true,
    })
  ).toBeVisible();
  await page.locator("summary").filter({ hasText: hit.title }).first().click();
  await expect(page.getByRole("link", { name: hit.url })).toHaveAttribute("href", hit.url);
  expect(reads).toHaveLength(1);
  expect(requests).toHaveLength(1);
});

test("take a Rabbit Hole into a recipe, resume mid-cook, correct it through CoreInput and reopen both versions", async ({
  page,
}) => {
  await open(page, false, "#/rabbit");
  await servePage(page);
  const sent: WorkRequest[] = [];
  await page.route("**/api/prototypes/strata/work", async (route) => {
    const input = route.request().postDataJSON() as WorkRequest;
    sent.push(input);
    const second = !!input.artifact;
    return route.fulfill({
      json: {
        proposal: {
          response: second ? "Compare with half the seasoning." : "Try a small ginger broth.",
          note: null,
          recipe: {
            title: "Ginger broth",
            servings: "2",
            duration: "5 min",
            notes: "",
            ingredients: [
              { name: "Stock", quantity: "600", unit: "ml", note: "" },
              { name: "Tare", quantity: second ? "10" : "20", unit: "ml", note: "" },
            ],
            steps: ["Warm the stock for 5 minutes.", "Stir in the tare."],
          },
          evidence: second
            ? []
            : [{ passage: 1, quote: "Try two stocks side by side.", note: "Compare the base." }],
          unresolved: second ? [] : ["Which stock did you prefer?"],
          study: null,
        },
        reader: null,
        readings: [],
        calls: [
          {
            role: "lead",
            model: input.modelId,
            ok: true,
            inputTokens: null,
            outputTokens: null,
            costUsd: null,
            basis: "unavailable",
            elapsedMs: 20,
          },
        ],
        warnings: [],
        elapsedMs: 20,
      },
    });
  });
  await click(page, "Bring to Strata");
  await page
    .getByRole("textbox", { name: "Edit or shorten this excerpt" })
    .fill("Try two stocks side by side.");
  await fill(page, "Page title", "Broth experiments");
  await click(page, "Save and open");
  await fill(page, "For this page only", "For two, less salt.");
  await click(page, "Ask Organic");
  await page.getByRole("checkbox", { name: /Broth alternatives/ }).check();
  const composer = page.getByRole("textbox", { name: "Message Organic" });
  await composer.fill("Turn the tasting idea into a broth recipe.");
  await click(page, "Send message");
  await page.getByRole("checkbox", { name: "Which stock did you prefer?" }).check();
  expect(sent[0]?.passages).toEqual([{ kind: "draft", text: "Try two stocks side by side." }]);
  expect(sent[0]?.direction).toBeUndefined();
  await click(page, "Use as draft");
  await fill(page, "Recipe name", "Saturday broth");
  await expect(page.getByLabel("Open question 1")).toHaveValue("Which stock did you prefer?");
  await click(page, "Keep version 1");
  await click(page, "Cook this version");
  await click(page, "Start timer");
  await click(page, "Next step");
  await fill(page, "Notes for this cook", "Too salty for me.");
  await click(page, "Save now");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const raw = await page.evaluate(() => JSON.stringify(localStorage));
  expect(raw).not.toContain("Too salty for me.");
  expect(raw).not.toContain("Saturday broth");
  await page.reload();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(page.getByLabel("Notes for this cook")).toHaveValue("Too salty for me.");
  await click(page, "Ask Organic");
  await page.getByRole("checkbox", { name: /Saturday broth/ }).check();
  await page.getByRole("checkbox", { name: /Cook notes/ }).check();
  await composer.fill("Too salty. Cut just the tare in half.");
  await click(page, "Send message");
  await expect(page.getByText("Compare with half the seasoning.")).toBeVisible();
  expect(sent[1]).toMatchObject({
    artifact: { recipe: { title: "Saturday broth" } },
    passages: [],
    observation: "Too salty for me.",
  });
  expect(JSON.stringify(sent[1])).not.toContain("Try two stocks");
  await click(page, "Restore Title");
  await click(page, "Edit preview");
  await expect(page.getByLabel("Recipe name")).toHaveValue("Saturday broth");
  await click(page, "Use as draft");
  await expect(page.getByLabel("Quantity 2")).toHaveValue("10");
  await click(page, "Keep version 2");
  await click(page, "Resume cooking");
  await expect(page.getByRole("checkbox", { name: /20 ml Tare/ })).toBeVisible();
  await click(page, "Finish cooking");
  await click(page, "Keep cook");
  await click(page, "Save now");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("10 ml Tare", { exact: true })).toBeVisible();
  await expect(page.getByLabel("For this page only")).toHaveValue("For two, less salt.");
  await click(page, "History");
  await expect(page.getByText(/From version 1/)).toBeVisible();
  await page.getByRole("button", { name: /Version 1 · Saturday/ }).click();
  await expect(page.getByText("20 ml Tare", { exact: true })).toBeVisible();
  await expect(page.getByText("Too salty for me.", { exact: true })).toBeVisible();
  await expect(page.getByText("Compare the base.", { exact: true })).toBeVisible();
  await page.getByText("Broth alternatives", { exact: false }).first().click();
  await expect(page.getByRole("link", { name: /Open branch/ })).toHaveAttribute(
    "href",
    /nodeId=node-2/
  );
});

test("copy one recalled detail from a reply, edit it for this page and remove it without querying or writing Memory", async ({
  page,
}) => {
  const operations: string[] = [];
  page.on("request", (req) => {
    if (/\/api\/(memory|memories|chat|prototypes\/strata\/work)/.test(req.url()))
      operations.push(req.url());
  });
  await open(page, false, "#/chat");
  await page.locator("[data-message-actions]").hover();
  await click(page, "Bring to Strata");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Cook for three.")).toHaveCount(0);
  await click(page, "Choose a memory shown in this reply");
  await click(page, "Cook for three.");
  await dialog.getByRole("textbox", { name: "Edit this copy" }).fill("This time it’s just two.");
  await page.getByLabel("Destination").selectOption("device");
  await fill(page, "Page title", "Kitchen window");
  await click(page, "Save and open");
  await expect(page.getByText(/Memory copy/)).toBeVisible();
  await page.reload();
  await page.getByText("Recalled in chat", { exact: false }).first().click();
  await expect(page.getByText("This time it’s just two.")).toBeVisible();
  await expect(page.getByText("Do not copy this option.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Open conversation/ })).toHaveAttribute(
    "href",
    "/chat/thread-1#message-reply-4"
  );
  await click(page, "Unlink and remove");
  await click(page, "Remove excerpt");
  await click(page, "Save now");
  await expect(page.getByText("Saved on device")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Page material · 0")).toBeVisible();
  expect(operations).toEqual([]);
});

test("the open page assistant adds a source through the active editor without losing a draft", async ({
  page,
}) => {
  await open(page, false, "#/synced");
  await page.getByRole("button", { name: /Start a recipe/ }).click();
  await fill(page, "Recipe name", "Leave this draft alone");
  await click(page, "Assistant");
  await page.locator("[data-message-actions]").hover();
  await click(page, "Bring to Strata");
  await expect(page.getByLabel("Destination")).toHaveValue("here");
  await click(page, "Save and open");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Recipe name")).toHaveValue("Leave this draft alone");
  await page.getByText("Chat excerpt", { exact: false }).first().click();
  await expect(page.getByText("Turn the darker side toward the window.")).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

test("compare a different day three and keep only a chosen change and one unresolved question", async ({
  page,
}) => {
  await open(page, false, "#/synced");
  const first =
    "Day 1 · Arrive.\nDay 2 · The river.\nDay 3 · Osaka.\nDay 4 · Market.\nDay 5 · Home.";
  const variant = first.replace("Osaka.", "Stay in Kyoto to wander and eat.");
  const asked: WorkRequest[] = [];
  await page.route("**/api/prototypes/strata/work", async (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        proposal: {
          response: "The middle day can stay open.",
          recipe: null,
          study: null,
          note: { title: "The trip", body: variant.replace("Home.", "Fly home early.") },
          unresolved: ["Check train time", "Choose a restaurant"],
          evidence: [],
        },
        reader: { reaction: "The river stands out.", question: "" },
        readings: [],
        warnings: [],
        elapsedMs: 30,
        calls: [
          {
            role: "lead",
            model: "synthetic",
            inputTokens: 120,
            outputTokens: 12,
            costUsd: null,
            basis: "unavailable",
            ok: true,
            elapsedMs: 20,
          },
        ],
      },
    });
  });
  await page.getByRole("button", { name: /Write a note/ }).click();
  await fill(page, "Note title", "The trip");
  await fill(page, "Text", first);
  await click(page, "Keep version 1");
  await click(page, "Ask Organic");
  await page.getByRole("checkbox", { name: /The trip/ }).check();
  await page.getByRole("checkbox", { name: /first impression/ }).check();
  await page
    .getByRole("textbox", { name: "Message Organic" })
    .fill("Keep day three open for food in Kyoto instead.");
  await click(page, "Send message");
  await expect(page.getByText("The river stands out.")).toBeVisible();
  await expect(button(page, "Restore Line 3")).toBeVisible();
  await click(page, "Restore Line 5");
  await page.getByRole("checkbox", { name: "Check train time" }).check();
  await snap(page, "choice");
  await click(page, "Use as draft");
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toHaveValue(variant);
  await expect(page.getByLabel("Open question 1")).toHaveValue("Check train time");
  await expect(page.getByLabel("Open question 2")).toHaveCount(0);
  await click(page, "Keep version 2");
  await expect(page.getByText("Check train time", { exact: true })).toBeVisible();
  await expect(page.getByText("Choose a restaurant", { exact: true })).toHaveCount(0);
  await click(page, "History");
  await page.getByRole("button", { name: /Version 1 · The trip/ }).click();
  await expect(page.getByText(/Day 3 · Osaka/)).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({
    artifact: { kind: "note", note: { body: first } },
    passages: [],
    freshReader: true,
  });
});

test("a lost save response followed by a retry creates one page and one excerpt", async ({
  page,
}) => {
  await open(page, false, "#/rabbit");
  const stored = buildStrataPageDefaults(
    "00000000-0000-4000-8000-000000000008",
    "Retry",
    "00000000-0000-4000-8000-000000000001"
  );
  stored.page.revision = 0;
  let creates = 0;
  let writes = 0;
  await page.route("**/fixture/page", async (route) => {
    const req = route.request();
    if (req.method() === "PUT" && !req.postDataJSON().id) creates++;
    if (req.method() !== "POST") return route.fulfill({ json: stored });
    const changes = req.postDataJSON() as StrataChanges;
    writes++;
    for (const section of changes.sections) stored.sections[section.key] = section;
    stored.page.revision = 1;
    await route.abort("connectionreset");
  });
  await click(page, "Bring to Strata");
  await fill(page, "Page title", "Retry");
  await click(page, "Save and open");
  await expect(page.getByRole("alert")).toContainText("Couldn’t confirm");
  await expect(page.getByLabel("Destination")).toHaveValue(stored.page.id);
  await expect(page.getByLabel("Destination").locator('option[value="new"]')).toHaveCount(1);
  await click(page, "Save and open");
  await expect(page.getByText("Page material · 1")).toBeVisible();
  expect(creates).toBe(1);
  expect(writes).toBe(1);
});
