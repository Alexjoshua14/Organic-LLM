import { expect, test } from "bun:test";

import { publishComposerHeight } from "@/lib/dom/composer-clearance";

const height = (element: Element) =>
  (element as HTMLElement).style.getPropertyValue("--arcadia-composer-height");

test("the composer's height is written to the elements that use it, and nothing else", () => {
  const chat = document.createElement("div");

  chat.innerHTML = `
    <div class="composer-clearance" data-user>
      <div class="conversation-scroll" data-user>
        <div class="composer-clearance" data-user><p data-message>Reply</p></div>
      </div>
    </div>`;
  const users = [chat, ...chat.querySelectorAll("[data-user]")];

  publishComposerHeight(chat, 60);
  publishComposerHeight(chat, 96);
  expect(users.map(height)).toEqual(["96px", "96px", "96px", "96px"]);
  expect(height(chat.querySelector("[data-message]")!)).toBe("");

  publishComposerHeight(chat, null);
  expect(users.map(height)).toEqual(["", "", "", ""]);
});
