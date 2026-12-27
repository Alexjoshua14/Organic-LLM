import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/**
 * COA-910: composer cookie settings only need the route id. Both thread pages must
 * start that read before awaiting loadChat so the two do not run back-to-back.
 */

function assertSettingsOverlapThreadLoad(path: string) {
  const source = readFileSync(path, "utf8");
  // generateMetadata also awaits loadChat; only the page body must overlap settings.
  const pageBody = source.slice(source.indexOf("export default async function"));
  const settingsStart = pageBody.indexOf("const settingsPromise = timeServerPhase");
  const awaitLoad = pageBody.indexOf("await loadChatForRequest");

  expect(settingsStart, `${path}: settingsPromise`).toBeGreaterThan(-1);
  expect(awaitLoad, `${path}: await loadChatForRequest`).toBeGreaterThan(-1);
  expect(settingsStart).toBeLessThan(awaitLoad);
  // Joined after a successful thread read (direct await or Promise.all entry).
  const joinAt = Math.max(
    pageBody.indexOf("await settingsPromise"),
    pageBody.indexOf("settingsPromise,\n  ]);"),
    pageBody.indexOf("settingsPromise\n  ]);")
  );
  expect(joinAt).toBeGreaterThan(awaitLoad);
}

describe("chat / Arcadia page parallel settings (COA-910)", () => {
  test("ChatPage starts composer settings before awaiting loadChat", () => {
    assertSettingsOverlapThreadLoad("app/chat/[slug]/page.tsx");
  });

  test("ArcadiaChatPage starts composer settings before awaiting loadChat", () => {
    assertSettingsOverlapThreadLoad("app/sandbox/arcadia/[slug]/page.tsx");
  });

  test("ArcadiaChatPage joins board metadata with the settings promise", () => {
    const source = readFileSync("app/sandbox/arcadia/[slug]/page.tsx", "utf8");

    expect(source).toMatch(
      /const \[hasSubagents,\s*parentView,\s*initialComposerSettings\] = await Promise\.all\(/
    );
    expect(source).toContain("settingsPromise");
  });
});
