import type { SearchHit } from "@/lib/strata/client-imports";
import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

import { StrataSourceIngestPanels } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceIngestBar";

const HITS: SearchHit[] = [
  { title: "Tide pools", url: "https://tides.example.com/pools", snippet: "Pools warm at noon." },
  { title: "Kelp", url: "https://kelp.example.org/", snippet: "" },
];

const realFetch = globalThis.fetch;
let hits: SearchHit[];
let checks: string[];
let check: (url: string) => Promise<Response> | Response;

const verdict = (embeddable: boolean) =>
  Response.json({ embeddable, host: "example.com", title: null });

beforeEach(() => {
  hits = HITS;
  checks = [];
  check = () => verdict(true);
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://organic.test");

    if (url.pathname === "/api/prototypes/strata/ingest") return Response.json({ results: hits });
    if (url.pathname !== "/api/stage/web-check") throw new Error(`Unexpected request: ${url}`);
    const target = url.searchParams.get("url")!;

    checks.push(target);

    return check(target);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

async function searched() {
  const onAppendNodes = mock((_nodes: StrataTextSourceNode[]) => {});
  const view = render(
    <StrataSourceIngestPanels
      pageId="page"
      mode="web"
      remaining={5}
      importDraft={{ current: null }}
      onAppendNodes={onAppendNodes}
      onPaste={() => {}}
    />
  );
  const query = view.getByLabelText("Search the web") as HTMLInputElement;

  fireEvent.change(query, { target: { value: "tide pools" } });
  fireEvent.submit(query.form!);
  const first = await view.findByRole("button", { name: hits[0]!.title });
  const frame = () => view.container.querySelector("iframe");

  return { view, query, first, frame, onAppendNodes };
}

const PAGE_TEXT = `Home About Skip to main content. The guidelines described in this guide focus on newly designed or newly constructed pools. ${"Lifts must meet the standard. ".repeat(30)}Final line.`;

function linkView(answer: () => Promise<Response> | Response) {
  const requests: unknown[] = [];

  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://organic.test");

    if (url.pathname === "/api/stage/web-check") return check(url.searchParams.get("url")!);
    if (url.pathname !== "/api/prototypes/strata/ingest") throw new Error(`Unexpected: ${url}`);
    requests.push(JSON.parse(String(init?.body)));

    return answer();
  }) as unknown as typeof fetch;
  const onAppendNodes = mock((_nodes: StrataTextSourceNode[]) => {});
  const view = render(
    <StrataSourceIngestPanels
      pageId="page"
      mode="url"
      remaining={5}
      importDraft={{ current: null }}
      onAppendNodes={onAppendNodes}
      onPaste={() => {}}
    />
  );
  const submit = (url: string) => {
    const field = view.getByLabelText("Import a web page") as HTMLInputElement;

    fireEvent.change(field, { target: { value: url } });
    fireEvent.submit(field.form!);
  };

  return { view, submit, onAppendNodes, requests };
}

const PAGE_URL = "https://www.pools.example.gov/guide/";
const PAGE_NODE = {
  id: "00000000-0000-4000-8000-000000000007",
  kind: "url" as const,
  title: "Swimming pools",
  body: PAGE_TEXT,
  createdAt: "2026-12-23T00:00:00.000Z",
  meta: { url: PAGE_URL },
};
const extracted = (extra: object = {}) => Response.json({ ok: true, node: PAGE_NODE, ...extra });

describe("Strata link preview", () => {
  test("shows source, title, a verbatim excerpt and the full text on request", async () => {
    const { view, submit, onAppendNodes, requests } = linkView(() => extracted());

    submit(PAGE_URL);
    const title = (await view.findByLabelText("Source title")) as HTMLInputElement;

    expect(title.value).toBe("Swimming pools");
    expect(view.getByText("pools.example.gov")).toBeTruthy();
    expect(view.getByRole("status").textContent).toMatch(/^Text extracted · \d+ words$/);
    const excerpt = view.container.querySelector("blockquote")!.textContent!;

    expect(view.getByText("Excerpt")).toBeTruthy();
    expect(excerpt.startsWith("The guidelines described in this guide")).toBe(true);
    expect(PAGE_TEXT).toContain(excerpt.replace(/…$/, ""));
    expect(view.container.textContent).not.toContain("Final line.");

    const toggle = view.getByRole("button", { name: "Read full text" });

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(view.getByRole("region", { name: "Full text" }).textContent).toBe(PAGE_TEXT);
    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(view.queryByRole("region", { name: "Full text" })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(onAppendNodes).not.toHaveBeenCalled();
    expect(requests).toEqual([{ op: "url_commit", pageId: "page", url: PAGE_URL }]);
  });

  test("Add saves the whole text under the edited title, without another request", async () => {
    const { view, submit, onAppendNodes, requests } = linkView(() => extracted());

    submit(PAGE_URL);
    fireEvent.change(await view.findByLabelText("Source title"), { target: { value: "Pools" } });
    fireEvent.click(view.getByRole("button", { name: "Add to sources" }));
    expect(onAppendNodes.mock.calls).toEqual([[[{ ...PAGE_NODE, title: "Pools" }]]]);
    expect(requests).toHaveLength(1);
  });

  test("says so when the page was cut short", async () => {
    const { view, submit } = linkView(() => extracted({ truncated: true }));

    submit(PAGE_URL);
    await view.findByLabelText("Source title");
    expect(view.getByRole("status").textContent).toContain(
      `first ${PAGE_TEXT.length.toLocaleString()} characters only`
    );
  });

  test("shows extraction in progress without claiming a result", async () => {
    let finish = (_: Response) => {};
    const { view, submit } = linkView(() => new Promise((resolve) => (finish = resolve)));

    submit(PAGE_URL);
    expect((await view.findByRole("status")).textContent).toBe("Extracting text…");
    expect(view.queryByText("Excerpt")).toBeNull();
    expect(view.queryByRole("button", { name: "Add to sources" })).toBeNull();
    await act(async () => finish(extracted()));
    await waitFor(() => expect(view.getByRole("status").textContent).toContain("Text extracted"));
  });

  const failures: [string, () => Promise<Response> | Response, string][] = [
    [
      "an extraction failure",
      () => Response.json({ error: "Couldn’t extract text." }, { status: 422 }),
      "Couldn’t extract text.",
    ],
    [
      "an empty page",
      () => Response.json({ node: { ...PAGE_NODE, body: "  " } }),
      "No readable text found",
    ],
    ["a network failure", () => Promise.reject(new Error("x")), "Check your connection"],
  ];

  for (const [name, answer, copy] of failures)
    test(`${name} offers the original and the page view, but nothing to add`, async () => {
      const { view, submit } = linkView(answer);

      submit(PAGE_URL);
      expect((await view.findByRole("alert")).textContent).toContain(copy);
      expect(view.getByRole("status").textContent).toBe("No text extracted");
      expect(view.queryByText("Excerpt")).toBeNull();
      expect(view.queryByRole("button", { name: "Add to sources" })).toBeNull();
      expect(view.getByRole("link", { name: /Open original/ }).getAttribute("href")).toBe(PAGE_URL);
      fireEvent.click(view.getByRole("button", { name: "View page" }));
      await waitFor(() => expect(view.container.querySelector("iframe")).toBeTruthy());
    });

  test("the page view reuses the glance, with its fallback and one original link", async () => {
    check = () => verdict(false);
    const { view, submit, onAppendNodes } = linkView(() => extracted());

    submit(PAGE_URL);
    await view.findByLabelText("Source title");
    const toggle = view.getByRole("button", { name: "View page" });

    fireEvent.click(toggle);
    await view.findByText(/can’t be previewed here/);
    expect(view.container.querySelector("iframe")).toBeNull();
    expect(view.getAllByRole("link", { name: /Open original/ })).toHaveLength(1);
    fireEvent.click(view.getByRole("button", { name: "Close preview" }));
    expect(document.activeElement).toBe(toggle);
    expect(view.getAllByRole("link", { name: /Open original/ })).toHaveLength(1);
    expect(onAppendNodes).not.toHaveBeenCalled();
  });

  test("an unsafe address never reaches the server or a preview", async () => {
    const { view, submit, requests } = linkView(() => extracted());

    submit("https://127.0.0.1/admin");
    expect((await view.findByRole("alert")).textContent).toBe("Host is not allowed");
    expect(view.queryByRole("region")).toBeNull();
    expect(requests).toEqual([]);
  });
});

describe("Strata web result glance", () => {
  test("a title opens a constrained frame in place and keeps the search", async () => {
    const { view, query, first, frame, onAppendNodes } = await searched();

    expect(checks).toEqual([]);
    expect(first.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(first);
    await waitFor(() => expect(frame()).toBeTruthy());

    expect(frame()!.getAttribute("src")).toBe(HITS[0]!.url);
    expect(frame()!.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
    expect(frame()!.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(first.getAttribute("aria-controls")!)).toBeTruthy();
    expect(query.value).toBe("tide pools");
    expect(view.getByRole("button", { name: "Kelp" })).toBeTruthy();
    expect(onAppendNodes).not.toHaveBeenCalled();

    const original = view.getByRole("link", { name: /Open original/ });

    expect(original.getAttribute("href")).toBe(HITS[0]!.url);
    expect(original.getAttribute("target")).toBe("_blank");
    expect(original.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test("a frame load event never becomes a claim that the page arrived", async () => {
    const { view, first, frame } = await searched();

    fireEvent.click(first);
    await waitFor(() => expect(frame()).toBeTruthy());
    fireEvent.load(frame()!);
    expect(view.getByRole("status").textContent).toContain("If this stays blank");
  });

  test("Close, Escape and the title each dismiss it and leave focus on the title", async () => {
    const { view, query, first, frame, onAppendNodes } = await searched();
    const workspaceEscape = mock((event: KeyboardEvent) => event.defaultPrevented);

    window.addEventListener("keydown", workspaceEscape);
    try {
      fireEvent.click(first);
      await waitFor(() => expect(frame()).toBeTruthy());
      fireEvent.click(view.getByRole("button", { name: "Close preview" }));
      expect(frame()).toBeNull();
      expect(document.activeElement).toBe(first);

      fireEvent.click(first);
      await waitFor(() => expect(frame()).toBeTruthy());
      const close = view.getByRole("button", { name: "Close preview" });

      close.focus();
      fireEvent.keyDown(close, { key: "Escape" });
      expect(view.queryByRole("region")).toBeNull();
      expect(document.activeElement).toBe(first);
      expect(workspaceEscape.mock.results[0]?.value).toBe(true);

      // Clicking plain text leaves focus on the page itself.
      fireEvent.click(first);
      first.blur();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(view.queryByRole("region")).toBeNull();
      expect(workspaceEscape.mock.results[1]?.value).toBe(true);

      // Escape elsewhere, such as in the assistant, is not ours.
      const elsewhere = document.body.appendChild(document.createElement("button"));

      fireEvent.click(first);
      fireEvent.keyDown(elsewhere, { key: "Escape" });
      expect(view.getByRole("region")).toBeTruthy();
      expect(workspaceEscape.mock.results[2]?.value).toBe(false);
      elsewhere.remove();
      fireEvent.click(first);

      fireEvent.click(first);
      fireEvent.click(first);
      expect(view.queryByRole("region")).toBeNull();
    } finally {
      window.removeEventListener("keydown", workspaceEscape);
    }
    expect(query.value).toBe("tide pools");
    expect(view.getByRole("button", { name: "Kelp" })).toBeTruthy();
    expect(onAppendNodes).not.toHaveBeenCalled();
  });

  const failures: [string, () => Promise<Response> | Response, string][] = [
    ["a refused page", () => verdict(false), "can’t be previewed here"],
    ["a rate limit", () => Response.json({ error: "x" }, { status: 429 }), "Couldn’t check"],
    ["a network failure", () => Promise.reject(new Error("offline")), "Couldn’t check"],
    ["a malformed answer", () => Response.json({}), "Couldn’t check"],
  ];

  for (const [name, answer, copy] of failures)
    test(`${name} shows an explanation and the original, never a frame`, async () => {
      check = answer;
      const { view, first, frame } = await searched();

      fireEvent.click(first);
      await waitFor(() => expect(view.getByRole("status").textContent).toContain(copy));
      expect(frame()).toBeNull();
      expect(view.getByRole("link", { name: /Open original/ }).getAttribute("href")).toBe(
        HITS[0]!.url
      );
    });

  test("a late answer for an earlier result can't affect the open one", async () => {
    const answers = new Map<string, (response: Response) => void>();

    check = (url) => new Promise((resolve) => answers.set(url, resolve));
    const { view, first, frame } = await searched();

    fireEvent.click(first);
    fireEvent.click(view.getByRole("button", { name: "Kelp" }));
    expect(view.getAllByRole("region")).toHaveLength(1);
    await act(async () => answers.get(HITS[0]!.url)!(verdict(true)));
    expect(frame()).toBeNull();
    await act(async () => answers.get(HITS[1]!.url)!(verdict(true)));
    await waitFor(() => expect(frame()?.getAttribute("src")).toBe(HITS[1]!.url));
    expect(view.container.querySelectorAll("iframe")).toHaveLength(1);
  });

  test("a new query drops the preview", async () => {
    const { view, query, first, frame } = await searched();

    fireEvent.click(first);
    await waitFor(() => expect(frame()).toBeTruthy());
    fireEvent.change(query, { target: { value: "kelp" } });
    expect(view.queryByRole("region")).toBeNull();
  });

  test("unsafe results are dropped, and address literals are never checked or framed", async () => {
    hits = [
      { title: "Address", url: "https://8.8.8.8/", snippet: "" },
      { title: "Private v6", url: "https://[fd00::1]/", snippet: "" },
      { title: "This app", url: `https://${window.location.hostname}./x`, snippet: "" },
      { title: "Script", url: "javascript:alert(1)", snippet: "" },
      { title: "Plain http", url: "http://example.com/", snippet: "" },
      { title: "Credentials", url: "https://user:pass@example.com/", snippet: "" },
      { title: "Loopback", url: "https://127.0.0.1/", snippet: "" },
    ];
    const { view, frame } = await searched();

    for (const title of ["Script", "Plain http", "Credentials", "Loopback"])
      expect(view.queryByText(title)).toBeNull();
    for (const title of ["Address", "Private v6", "This app"]) {
      fireEvent.click(view.getByRole("button", { name: title }));
      expect(view.getByRole("status").textContent).toContain("can’t be previewed here");
      expect(frame()).toBeNull();
    }
    expect(checks).toEqual([]);
  });

  for (const open of [false, true])
    test(`adding works with the preview ${open ? "open" : "closed"}`, async () => {
      const { view, first, frame, onAppendNodes } = await searched();

      if (open) {
        fireEvent.click(first);
        await waitFor(() => expect(frame()).toBeTruthy());
      }
      for (const add of view.getAllByRole("button", { name: "Add to sources" }))
        fireEvent.click(add);

      expect(onAppendNodes).toHaveBeenCalledTimes(2);
      expect(onAppendNodes.mock.calls[0]![0]).toEqual([
        expect.objectContaining({
          kind: "web_query",
          title: "Tide pools",
          body: `Pools warm at noon.\n\nSource URL: ${HITS[0]!.url}`,
          meta: { url: HITS[0]!.url, query: "tide pools" },
        }),
      ]);
      expect(onAppendNodes.mock.calls[1]![0]).toEqual([
        expect.objectContaining({
          kind: "web_query",
          title: "Kelp",
          body: `Source URL: ${HITS[1]!.url}`,
          meta: { url: HITS[1]!.url, query: "tide pools" },
        }),
      ]);
    });

  // docs/design/focus-feedback.md: Lumen is a glow. `organic-focus` draws a hard line.
  test("a focused result title glows and never takes the focus line", async () => {
    const { first } = await searched();

    expect(first.classList.contains("organic-focus")).toBe(false);
    expect(first.classList.contains("organic-lumen-field")).toBe(true);
    // outline-none would also drop the forced-colors outline.
    expect(first.classList.contains("focus-visible:outline-hidden")).toBe(true);
  });
});
