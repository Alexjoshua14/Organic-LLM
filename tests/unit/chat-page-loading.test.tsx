import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ArcadiaPageLoading } from "@/app/sandbox/arcadia/_components/arcadia-page-loading";
import { ChatPageLoading } from "@/components/chat/chat-page-loading";

describe("chat route fallbacks", () => {
  for (const surface of ["chat", "arcadia"] as const) {
    test(`${surface} has an inert thread and one loading status before client code runs`, () => {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(
        surface === "chat" ? <ChatPageLoading framed={false} /> : <ArcadiaPageLoading />
      );

      const statuses = root.querySelectorAll('[role="status"]');
      expect(statuses).toHaveLength(1);
      expect(statuses[0].getAttribute("aria-live")).toBe("polite");
      expect(statuses[0].getAttribute("aria-busy")).toBe("true");
      expect(statuses[0].textContent).toBe(surface === "chat" ? "Loading chat" : "Loading thread");
      expect(root.querySelector("[data-thread-loading]")?.getAttribute("data-thread-loading")).toBe(
        surface
      );
      for (const field of ["[data-loading-column]", "[data-loading-composer]"]) {
        expect(root.querySelector(field)?.closest('[aria-hidden="true"]')).toBeTruthy();
      }
      expect(
        root.querySelector(
          "a,button,input,textarea,[tabindex],[contenteditable],[data-prompt-input-shell]"
        )
      ).toBeNull();
      const shell = root.querySelector("[data-loading-composer]")!;
      expect(shell.querySelector("[data-shell-hint]")?.textContent).toBe("Drop a thought");
      for (const action of ["options", "add", "mic", "send"]) {
        expect(shell.querySelector(`[data-shell-action="${action}"] svg`)).not.toBeNull();
      }
      expect(shell.querySelector(".skeleton, [data-slot=skeleton]")).toBeNull();
      expect(root.querySelector("[data-page-chrome]")).toBeNull();
    });
  }

  test("Spark retains its standalone presence", () => {
    const html = renderToStaticMarkup(<ChatPageLoading framed={false} surface="spark" />);
    expect(html).toContain("chat-page-loading__presence");
    expect(html).not.toContain("data-thread-loading");
  });
});
