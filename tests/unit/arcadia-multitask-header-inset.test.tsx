import { afterEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

import { MultitaskDashboard } from "@/app/sandbox/arcadia/_components/multitask-dashboard";
import { ArcadiaMultitaskProvider } from "@/app/sandbox/arcadia/_components/multitask-provider";
import {
  MULTITASK_HEADER_HEIGHT_FALLBACK,
  MULTITASK_HEADER_HEIGHT_VAR,
  multitaskHeaderInsetInitial,
} from "@/app/sandbox/arcadia/_components/use-multitask-header-inset";
import { SidebarProvider } from "@/components/third-party/ui/sidebar";
import { AppRouterProvider } from "../helpers/app-router";
import { render } from "../helpers/render";

afterEach(cleanup);

function setup(condensed: boolean) {
  const restore = {
    fetch: globalThis.fetch,
    media: window.matchMedia,
    observer: globalThis.ResizeObserver,
    offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
  };
  const observers: Array<() => void> = [];
  let headerHeight = 0;

  globalThis.fetch = (async () =>
    Response.json({ enabled: true, activeStreamId: null, subagents: [] })) as typeof fetch;
  window.matchMedia = ((query: string) => ({
    matches: condensed && query.includes("max-width"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
    onchange: null,
  })) as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) {
      observers.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.tagName === "HEADER" ? headerHeight : 0;
    },
  });

  return {
    resize(next: number) {
      headerHeight = next;
      observers.forEach((notify) => notify());
    },
    restore() {
      cleanup();
      globalThis.fetch = restore.fetch;
      window.matchMedia = restore.media;
      globalThis.ResizeObserver = restore.observer;
      if (restore.offsetHeight) {
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", restore.offsetHeight);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
      }
    },
  };
}

async function mount() {
  let app!: ReturnType<typeof render>;

  await act(async () => {
    app = render(
      <AppRouterProvider>
        <SidebarProvider>
          <ArcadiaMultitaskProvider
            threadId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
            initialMultitaskView
          >
            <MultitaskDashboard>
              <input aria-label="Draft" />
            </MultitaskDashboard>
          </ArcadiaMultitaskProvider>
        </SidebarProvider>
      </AppRouterProvider>
    );
  });

  const root = app.container.querySelector<HTMLElement>("[data-multitask-enabled]")!;

  return { app, root, inset: () => root.style.getPropertyValue(MULTITASK_HEADER_HEIGHT_VAR) };
}

describe("multiagent header inset", () => {
  test("the variable is never empty: a fallback before the first measure, then the measured height", async () => {
    const env = setup(true);

    try {
      const { app, root, inset } = await mount();
      const header = app.container.querySelector("header")!;

      expect(header.className).toContain("absolute");
      expect(root.style.paddingTop).toBe("");
      expect(inset()).toBe(MULTITASK_HEADER_HEIGHT_FALLBACK);
      expect(inset()).not.toBe("");

      act(() => env.resize(52));
      expect(inset()).toBe("52px");

      // A header that collapses to nothing falls back rather than leaving the chat with no inset.
      act(() => env.resize(0));
      expect(inset()).toBe(MULTITASK_HEADER_HEIGHT_FALLBACK);
    } finally {
      env.restore();
    }
  });

  test("the Agents board keeps the header in flow, so the chat takes no inset", async () => {
    const env = setup(true);

    try {
      const { app, root, inset } = await mount();

      fireEvent.click(app.getByRole("button", { name: "Agents", exact: true }));
      expect(app.container.querySelector("header")!.className).not.toContain("absolute");
      expect(root.style.paddingTop).not.toBe("");
      expect(inset()).toBe("0px");

      fireEvent.click(app.getByRole("button", { name: "Chat", exact: true }));
      expect(inset()).not.toBe("0px");
    } finally {
      env.restore();
    }
  });

  test("wide layout keeps the header in flow", async () => {
    const env = setup(false);

    try {
      const { app, inset } = await mount();

      expect(app.container.querySelector("header")!.className).not.toContain("absolute");
      expect(inset()).toBe("0px");
    } finally {
      env.restore();
    }
  });

  test("the first paint already carries a value", () => {
    expect(multitaskHeaderInsetInitial(true)).toBe(MULTITASK_HEADER_HEIGHT_FALLBACK);
    expect(multitaskHeaderInsetInitial(false)).toBe("0px");
  });
});
