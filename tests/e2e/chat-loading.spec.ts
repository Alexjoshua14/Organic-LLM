import { expect, test, type Page } from "@playwright/test";

import { CORE_INPUT_LAYOUT } from "../../components/chat/core-input/layout-breakpoints";
import { MULTITASK_DASHBOARD_WIDE_MIN_PX } from "../../lib/arcadia/multitask/layout-mode";
import { buildComponentPage } from "../fixtures/component-browser";

let open: ReturnType<typeof buildComponentPage>;
test.beforeAll(() => {
  open = buildComponentPage("tests/fixtures/chat-loading-harness.tsx");
});

// Checking just the settled screenshot misses the old first frame at the top of a long thread.
// Sample through Suspense resolution or hydration, including the editor's first layout pass.
async function handoff(page: Page) {
  return page.evaluate(async () => {
    const find = (query: string) => document.querySelector<HTMLElement>(query);
    const frame = () => {
      const loading = find("[data-thread-loading]");
      const input = find("[data-loading-composer]") ?? find("[data-prompt-input-shell]")!;
      if (!loading && !find(".conversation-scroll"))
        throw Error("Lost the conversation during the handoff");
      const column =
        find("[data-loading-column]") ??
        find(".conversation-scroll")!.firstElementChild!.firstElementChild!;
      const reply = find('[data-dissect-origin="reply-4"]');
      const rect = (element: Element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return [left, top, width, height];
      };
      const dock = rect(input);
      const measure = rect(column);
      const board = find("[data-multitask-enabled=true] > header");
      const visible = (selector: string) =>
        [...input.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length);
      const action = (name: string, live: string) => {
        const node = visible(`[data-shell-action="${name}"],${live}`);

        return node ? rect(node) : null;
      };
      const hint = visible("[data-shell-hint],p[data-placeholder]");
      const hintStyle = hint && getComputedStyle(hint, hint.matches("p") ? "::before" : null);
      const controls = {
        options: action("options", '[aria-label="Composer options"]'),
        add: action("add", '[data-lesson-target="add"]'),
        mic: action("mic", '[aria-label="Dictate message"]'),
        send: action("send", '[data-lesson-target="send"]'),
        hint: hint &&
          hintStyle && {
            // The hint overlays a full-width paragraph after the editor attaches.
            origin: rect(hint).slice(0, 2),
            label: hint.dataset.placeholder ?? hint.textContent,
            color: hintStyle.color,
            size: hintStyle.fontSize,
            opacity: hintStyle.opacity,
          },
      };

      return {
        page: rect(find("[data-page-chrome]")!),
        root: rect(loading ?? find("[data-arcadia-chat-root]")!),
        header: board && rect(board),
        dock,
        controls,
        radius: getComputedStyle(input).borderRadius,
        column: [measure[0], measure[2]],
        replyBottom: reply?.getBoundingClientRect().bottom ?? null,
        loading: Boolean(loading),
        editable: Boolean(find('.editor-surface[contenteditable="true"]')),
        overflow: document.documentElement.scrollWidth - innerWidth,
        motion: getComputedStyle(find(".thread-preview") ?? find(".conversation-scroll")!)
          .animationName,
      };
    };
    // The boxes can stay fixed while an individual control moves. Also check the
    // browser's layout-shift entries in engines that expose them.
    type ShiftSource = {
      node: Node | null;
      previousRect: DOMRectReadOnly;
      currentRect: DOMRectReadOnly;
    };
    const shifts: { value: number; sources: string[] }[] = [];
    const record = (entries: PerformanceEntry[]) => {
      for (const entry of entries) {
        const { value, sources } = entry as PerformanceEntry & {
          value: number;
          sources: ShiftSource[];
        };
        // The light font can change a text baseline by one pixel. Keep it in the
        // score, but fail on a moving control, container, or larger text movement.
        const moved = sources.filter(
          ({ node, previousRect: from, currentRect: to }) =>
            node?.nodeType !== Node.TEXT_NODE ||
            Math.abs(from.y - to.y) > 1 ||
            from.x !== to.x ||
            from.width !== to.width ||
            from.height !== to.height
        );
        shifts.push({
          value,
          sources: sources.length ? moved.map((s) => s.node?.nodeName ?? "removed") : ["unknown"],
        });
      }
    };
    const observer = PerformanceObserver.supportedEntryTypes.includes("layout-shift")
      ? new PerformanceObserver((list) => record(list.getEntries()))
      : null;
    observer?.observe({ type: "layout-shift" });
    const start = frame();
    const frames: (typeof start)[] = [];
    let editableFrames = 0;
    const deadline = performance.now() + 5000;
    window.dispatchEvent(new Event("reveal-thread"));
    while (editableFrames < 15 && performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const current = frame();

      if (current.editable) editableFrames++;
      if (JSON.stringify(frames.at(-1)) !== JSON.stringify(current)) frames.push(current);
    }
    if (observer) {
      record(observer.takeRecords());
      observer.disconnect();
    }
    return { start, frames, editableFrames, shifts: observer ? shifts : null };
  });
}

type Case = {
  title: string;
  surface: "chat" | "arcadia";
  width: number;
  height?: number;
  touch?: boolean;
  flags?: string;
  reduce?: boolean;
  dark?: boolean;
};

const cases: Case[] = [];
for (const surface of ["chat", "arcadia"] as const) {
  cases.push(
    { surface, title: "desktop", width: 1280, dark: true },
    { surface, title: "mobile", width: 390, height: 844, touch: true },
    { surface, title: "sidebar", width: 840, flags: "sidebar", reduce: true },
    {
      surface,
      title: "stacked",
      width: 320,
      height: 588,
      flags: "direct",
      touch: true,
      dark: true,
    },
    { surface, title: "empty", width: 1180, flags: "empty", reduce: true },
    { surface, title: "short", width: 1280, flags: "brief&direct" },
    { surface, title: "new phone", width: 375, height: 800, touch: true, flags: "empty&direct" },
    { surface, title: "landscape", width: 740, height: 360, touch: true, dark: true }
  );
}
cases.push(
  { surface: "chat", title: "direct", width: 1280, flags: "direct" },
  { surface: "arcadia", title: "classic", width: 1280, flags: "classic", dark: true },
  { surface: "arcadia", title: "board", width: 1440, flags: "board&direct", dark: true },
  {
    surface: "arcadia",
    title: "short phone board",
    width: 390,
    height: 844,
    flags: "board&brief&direct",
    touch: true,
  },
  {
    surface: "arcadia",
    title: "phone board",
    width: 390,
    height: 844,
    flags: "board&direct",
    touch: true,
  },
  {
    surface: "arcadia",
    title: "phone classic",
    width: 360,
    height: 740,
    flags: "classic&direct",
    touch: true,
  }
);
for (const width of [MULTITASK_DASHBOARD_WIDE_MIN_PX - 1, MULTITASK_DASHBOARD_WIDE_MIN_PX]) {
  cases.push({ surface: "arcadia", title: `toolbar ${width}`, width, flags: "board&brief&direct" });
}
cases.push({
  surface: "arcadia",
  title: "board switch",
  width: 390,
  height: 844,
  touch: true,
  flags: "board",
});
for (const offset of [-1, 0, 1]) {
  // sm:px-7 leaves two 28px gutters at this width.
  const width = CORE_INPUT_LAYOUT.condensedAtPx + offset;
  cases.push({ surface: "chat", title: `shell ${width}`, width: width + 56, flags: "direct" });
}

for (const {
  title,
  surface,
  width,
  height = 800,
  touch = false,
  flags = "",
  reduce = false,
  dark = false,
} of cases) {
  test.describe(`${surface} ${title}`, () => {
    test.use({
      viewport: { width, height },
      hasTouch: touch,
      reducedMotion: reduce ? "reduce" : "no-preference",
    });
    test("stays in place from the waiting frame through the first editable frame", async ({
      page,
      browserName,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await open(page, dark, `surface=${surface}&${flags}`, touch ? 32 : 0);
      await expect(page.locator("[data-loading-composer]")).toBeVisible();
      // A weight that lands mid-handoff changes the height of lines that mix weights by up to a
      // pixel. This test is about the layout, so have every face ready before measuring.
      await page.evaluate(async () => {
        await Promise.all(
          [300, 400, 500, 700].map((weight) => document.fonts.load(`${weight} 1em Satoshi`))
        );
      });
      const capture = process.env.LOADING_CAPTURES;
      const save = async (state: string) => {
        if (capture && browserName === "chromium") {
          await page.screenshot({
            path: `${capture}/${surface}-${title}-${state}.png`,
            animations: "disabled",
          });
        }
      };
      await save("loading");
      const { start, frames, editableFrames, shifts } = await handoff(page);
      const ready = frames.at(-1)!;
      expect(errors).toEqual([]);
      expect(start.loading).toBe(!flags.includes("direct"));
      expect(start.editable).toBe(false);
      if (!reduce && start.loading) expect(start.motion).toContain("thread-preview-enter");
      expect(editableFrames).toBe(15);
      expect(ready.editable).toBe(true);
      if (browserName === "chromium") expect(shifts).not.toBeNull();
      const shift = shifts?.reduce((total, item) => total + item.value, 0);
      if (shifts) {
        expect(
          shifts.filter((item) => item.sources.length),
          "Layout shifts during handoff"
        ).toEqual([]);
        expect(shift).toBeLessThan(0.001);
      }
      expect(ready.loading).toBe(false);
      expect(ready.controls.hint).toMatchObject({ label: "Drop a thought", opacity: "1" });
      for (const action of ["add", "mic", "send"] as const) {
        expect(ready.controls[action]).not.toBeNull();
      }
      if (!reduce) expect(ready.motion).toBe("thread-arrive");
      await expect(page.locator("[data-loading-composer], [data-thread-loading]")).toHaveCount(0);

      const replyBottoms = `Reply bottoms: ${[start, ...frames].map((frame) => frame.replyBottom)}`;

      for (const frame of [start, ...frames]) {
        expect(frame.page).toEqual(ready.page);
        expect(frame.root).toEqual(ready.root);
        expect(frame.header).toEqual(ready.header);
        expect(frame.dock).toEqual(ready.dock);
        expect(frame.controls).toEqual(ready.controls);
        expect(frame.radius).toBe(ready.radius);
        expect(frame.column).toEqual(ready.column);
        expect(frame.overflow).toBeLessThanOrEqual(0);
        if (reduce) expect(frame.motion).toBe("none");
        if (!frame.loading && !flags.includes("empty")) {
          expect(frame.replyBottom).not.toBeNull();
          // The follower stops within one pixel of the bottom. WebKit also rounds scrollTop.
          expect(
            Math.abs(frame.replyBottom! - ready.replyBottom!),
            replyBottoms
          ).toBeLessThanOrEqual(2);
          expect(frame.replyBottom!).toBeGreaterThan(0);
          expect(frame.replyBottom!).toBeLessThanOrEqual(frame.dock[1]);
        }
      }
      if (title.startsWith("shell ")) {
        expect(ready.dock[2]).toBe(width - 56);
        await expect(page.locator(".core-input-compact-row")).toHaveCount(
          ready.dock[2] < CORE_INPUT_LAYOUT.condensedAtPx ? 1 : 0
        );
      }
      if (capture) {
        const drift = Math.max(
          ...[start, ...frames].map((frame) =>
            frame.replyBottom == null ? 0 : Math.abs(frame.replyBottom - ready.replyBottom!)
          )
        );
        console.log(JSON.stringify({ surface, title, dock: ready.dock, drift, shift }));
      }
      await save("ready");
    });
  });
}
