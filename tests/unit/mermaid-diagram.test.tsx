import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";
import { waitForElement } from "../helpers/wait";

/**
 * Mermaid's real `render()` needs browser-only globals (CSSStyleSheet) that
 * JSDOM lacks, so we mock the module and assert the component's contract:
 * it parses, renders, sanitizes the SVG into the DOM, and falls back to an
 * error state when Mermaid throws. End-to-end visual rendering is covered by
 * the Playwright e2e (tests/e2e/mermaid.spec.ts).
 */
const mermaidMock = {
  initialize: (_cfg: unknown) => {},
  parse: async (_code: string) => true,
  render: async (_id: string, _code: string) => ({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><text>Hello</text></g></svg>',
  }),
};

mock.module("mermaid", () => ({ default: mermaidMock }));

// Keep the test focused on render/sanitize/error logic, not HeroUI internals.
mock.module("@heroui/modal", () => ({
  Modal: ({ children }: { children: React.ReactNode }) => children,
  ModalContent: ({ children }: { children: React.ReactNode }) => children,
  ModalHeader: ({ children }: { children: React.ReactNode }) => children,
  ModalBody: ({ children }: { children: React.ReactNode }) => children,
  ModalFooter: ({ children }: { children: React.ReactNode }) => children,
  useDisclosure: () => ({ isOpen: false, onOpen: () => {}, onOpenChange: () => {} }),
}));

const { MermaidDiagram } = await import("@/components/blog/mermaid-diagram");
const { DiagramNodeLinksProvider } = await import("@/lib/mermaid/diagram-node-links-context");

beforeEach(() => {
  mermaidMock.initialize = () => {};
  mermaidMock.parse = async () => true;
  mermaidMock.render = async () => ({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><text>Hello</text></g></svg>',
  });
});

afterEach(() => cleanup());

describe("MermaidDiagram", () => {
  test("renders the diagram SVG with an accessible role/label", async () => {
    const { container } = render(<MermaidDiagram code="flowchart TD\n  A --> B" />);

    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });

    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toBe("Diagram");
    expect(container.textContent).toContain("Hello");
  });

  test("sanitizes script tags out of Mermaid's SVG output before injecting", async () => {
    mermaidMock.render = async () => ({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><g class="node"><text>Safe</text></g></svg>',
    });

    const { container } = render(<MermaidDiagram code="flowchart TD\n  A --> B" />);

    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });

    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("Safe");
  });

  test("keeps a rendered diagram when post-render layering would throw (nodes not under root)", async () => {
    // `.nodes` nested under a wrapper (not a direct child of root) would make
    // root.insertBefore(edgePaths, nodes) throw NotFoundError — must not blank the diagram.
    mermaidMock.render = async () => ({
      svg:
        '<svg xmlns="http://www.w3.org/2000/svg"><g>' +
        '<g class="wrap"><g class="nodes"><text>Kept</text></g></g>' +
        '<g class="edgePaths"></g><g class="edgeLabels"></g>' +
        "</g></svg>",
    });

    const { container } = render(<MermaidDiagram code="stateDiagram-v2\n  [*] --> Idle" />);

    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });

    expect(container.textContent).toContain("Kept");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  test("recovers once a streamed diagram finishes arriving", async () => {
    // Mid-stream the fence is half-written, so Mermaid rejects it; the error
    // must not outlive the chunk that completes the source.
    let sourceIsPartial = true;
    const rejectPartial = () => {
      if (sourceIsPartial) throw new Error("Parse error on line 4");
    };

    mermaidMock.parse = async () => {
      rejectPartial();

      return true;
    };
    mermaidMock.render = async () => {
      rejectPartial();

      return { svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Complete</text></svg>' };
    };

    const { container, queryByRole, rerender } = render(
      <MermaidDiagram code={'flowchart LR\n  Q1["'} />
    );

    await waitForElement(() => queryByRole("alert"));

    sourceIsPartial = false;
    rerender(<MermaidDiagram code={'flowchart LR\n  Q1["User query"]'} />);

    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("Complete");
  });

  test("gives concurrent diagrams distinct render ids and never overlaps them", async () => {
    // Mermaid keys its scratch DOM off the render id alone and parses into
    // module-level state, so two diagrams sharing an id (or running at the same
    // time) delete each other's working elements mid-render.
    const ids: string[] = [];
    let inFlight = 0;
    let sawOverlap = false;

    mermaidMock.render = async (id: string) => {
      ids.push(id);
      inFlight += 1;
      if (inFlight > 1) sawOverlap = true;

      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;

      return { svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${id}</text></svg>` };
    };

    const { container } = render(
      <>
        <MermaidDiagram code="flowchart TD\n  A --> B" />
        <MermaidDiagram code="flowchart TD\n  C --> D" />
        <MermaidDiagram code="flowchart TD\n  E --> F" />
      </>
    );

    await waitFor(() => {
      expect(container.querySelectorAll("svg").length).toBe(3);
    });

    expect(ids.length).toBe(3);
    expect(new Set(ids).size).toBe(3);
    expect(sawOverlap).toBe(false);
  });

  test("falls back to an error message when Mermaid cannot render", async () => {
    mermaidMock.parse = async () => {
      throw new Error("Parse error on line 1");
    };
    mermaidMock.render = async () => {
      throw new Error("Parse error on line 1");
    };

    const { container, queryByRole } = render(<MermaidDiagram code="flowchart TD\n  A -->" />);

    const alert = await waitForElement(() => queryByRole("alert"));
    expect(alert.textContent).toContain("Diagram could not be rendered");
    expect(container.querySelector("svg")).toBeNull();
  });

  // Reported 2026-12-27: clicking In Progress opened a menu headed by a stray "*".
  test("heads the node menu with the name drawn on the node", async () => {
    const row = (text: string) => `<tspan class="text-outer-tspan">${text}</tspan>`;
    const node = (id: string, text: string) =>
      `<g class="node" id="mermaid-r1-1-state-${id}"><text>${text}</text></g>`;

    mermaidMock.render = async () => ({
      svg:
        '<svg xmlns="http://www.w3.org/2000/svg">' +
        node("InProgress-2", row("In Progress")) +
        node("Review-3", row("Waiting for") + row("review")) +
        node("root_start-1", "") +
        "</svg>",
    });

    const { container, getByRole } = render(
      <DiagramNodeLinksProvider>
        <MermaidDiagram
          interactive
          code={"stateDiagram-v2\n  Triaged --> InProgress\n  [*] --> Triaged"}
        />
      </DiagramNodeLinksProvider>
    );

    await waitFor(() => {
      expect(container.querySelectorAll("[data-mermaid-node-id]").length).toBe(3);
    });

    for (const [id, name] of [
      ["InProgress", "In Progress"],
      ["Review", "Waiting for review"],
      ["root_start", "Start"],
    ]) {
      fireEvent.click(container.querySelector(`[data-mermaid-node-id="${id}"]`)!);
      expect(getByRole("menu").querySelector("p")?.textContent).toBe(name);
    }
  });
});
