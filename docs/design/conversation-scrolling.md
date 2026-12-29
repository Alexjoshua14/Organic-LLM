# Conversation scrolling

The shared [`Conversation`](../../components/third-party/ai-elements/conversation.tsx) wraps
`use-stick-to-bottom`. Arcadia uses this wrapper through
[`Chat`](../../components/chat/chat.tsx) and [`ChatThread`](../../components/chat/chat-thread.tsx).

Manual scrolling belongs to the browser. Keep the library's existing escape-on-upward-input,
selection handling, and nested-scroll behavior when changing automatic following. The craft
priority is preserving the reader's place and allowing immediate interruption.

## Automatic motion

- Initial positioning is instant by default. Content growth follows the library's existing
  smooth behavior while the reader remains attached to the bottom.
- Under `prefers-reduced-motion: reduce`, initial positioning and resize-following are instant.
  Explicit `initial={false}` and `resize={false}` remain disabled.
- Jump-to-latest respects reduced motion and has the accessible name **Scroll to latest
  message**. Callers can override its accessible name through the button props.

- Following counts as arrived within one pixel of the end, so an idle thread writes no scroll
  positions.
- The follower reads back the position it last asked for, not the browser's rounded copy
  ([`rememberScrollTop`](../../lib/dom/remember-scroll-top.ts)). Safari cuts the fraction off
  `scrollTop` on every read and write, so away from 100% zoom each animation step lost a pixel
  and the thread bounced for as long as a reply was streaming. It also covers an end that
  rounding puts just past the furthest position the browser can reach.

This follows the [design backbone](./README.md#principles-product-wide). The change does not
introduce custom wheel inertia, a new scroll engine, or different spring constants.

## Earlier Arcadia messages

Arcadia and Aion start with the latest ten messages. Position the first page at the follower's
target before paint so the oldest visible message does not flash first. Only a new thread gets
this initial positioning. Leave subsequent resizes, new replies and manual scrolling to the
follower.

Scrolling upward within half a viewport of the top requests one older page. A short first
page waits for an upward gesture or the **Load earlier messages** button. The same button
offers a retry after a failed read.

Capture the first visible row when a page arrives, since the reader can move during a request.
After prepending, restore that row's screen position before paint. If the reader already jumped
to the latest reply, leave following in charge. Loading history never replaces the live reply.

The paged cases in `tests/e2e/dissection.spec.ts` exercise these behaviors in the real Arcadia
thread with synthetic messages and intercepted requests.

To time the latest ten of 222 synthetic messages, run on an idle machine.

```bash
ARCADIA_BENCHMARK=1 bun run test:e2e --config tests/e2e/dissection.playwright.config.ts --grep "Arcadia opening benchmark"
```

Compare medians in the same browser on the same machine. The fixture uses a desktop viewport
and reduced motion. Each mode discards one warmup and measures nine openings. A fresh mount
includes the shell. A switch keeps the shell and remounts the thread.

The timer starts with data already available and ends on the frame following a positioned
transcript with the last reply and editor mounted. The browser can present pixels later.
Fresh runs also report first contentful paint when the browser exposes it. For navigation,
network and server time, use the [performance journeys](../perf-journeys.md).

Set `ARCADIA_BENCHMARK=paste` to include a large Markdown prompt in the last ten messages.
The six-line user preview mounts up to six complete blocks per text part. **Show more** renders
the rest. A list or code fence stays intact even when it runs past the visible lines.

## Regression checks

Run the isolated browser suite with:

```bash
bun run test:e2e --config tests/e2e/scroll.playwright.config.ts
```

The suite bundles the actual shared component into a synthetic long conversation. All browser
requests are fulfilled locally; it needs no dev server, authentication, stored chats, or LLM.
Playwright's matching Chromium headless shell must be installed. An existing compatible test
binary can be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

The desktop, reduced-motion, mobile-viewport, and short-viewport projects check:

- Initial positioning, thread remounts, and explicit automatic-scrolling opt-outs.
- Streaming while following and while reading earlier text.
- Named jump-to-latest behavior and interruption by upward input.
- Nested scrolling, late layout growth, collapsing earlier content, and composer resizing.
- Keyboard PageUp and instant arrival under reduced motion.
- Following at 85% zoom, which also runs in Safari's engine (`--project webkit-zoom`).

The fixture uses its own minimal layout styles. These checks cover the shared component's
scrolling contract; they do not establish full Arcadia layout, Safari/iOS touch behavior,
physical trackpad feel, or production performance. Validate those in the real app before
changing inertia, anchoring policy, or automatic-follow thresholds.
