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
  rounding puts just past the furthest position the browser can reach. The first animation
  step has zero elapsed time. Skipping that unchanged write keeps a native zoom adjustment
  from being rounded a second time.

## Staying with a reply

A reader within **160 pixels** of the end keeps following
([`NEAR_END_PX`](../../lib/dom/follow-near-end.ts), edge included). One mouse wheel notch (100px)
stays inside, with room for the little that following trails a reply; a second notch leaves. The library's own 70px
only applies to someone scrolling down, and it skips scrolls that land while the thread is growing,
which in practice asked for the exact end.

- Any upward movement still lets go at once, so nothing pulls against a scroll in progress. If the
  reader stops inside the distance, following resumes with the next growth below them.
- The reader has stopped after 500ms without moving up, or 100ms after moving down. The longer
  wait lets someone leave one notch or key press at a time.
- The distance is measured where the reader stopped. What the reply adds afterwards doesn't count.
- An idle thread doesn't move, and neither does one that only grows above the reader.
- A resting finger or selected text holds the thread in place.
- Only the reader's own wheel, touch, scrollbar or keyboard scrolling brings following back.
  `stopScroll()`, a restored position and `resize={false}` stay as they were set.
- The jump control shows while following is off and the reader is more than 70px from the end.

- The end stays in view when the space around the thread changes, not only when the thread does
  ([`keepEndInView`](../../lib/dom/keep-end-in-view.ts)). The library watches the content's own
  height, so a composer that grew with its draft slid over the last reply's actions. The thread
  moves by the room it lost before the frame is painted. WebKit can pull the scroll position
  back when a draft collapses and skip that intermediate resize if typing resumes immediately.
  The next expansion uses the last observed position plus any progress made since then.
  A reader who has scrolled away is never moved.

## The composer's height

Where the composer floats over the transcript, Chat publishes its height as
`--arcadia-composer-height`. The property is registered as **not inherited**
([`composer-clearance.css`](../../components/chat/composer-clearance.css)): an inherited value
restyled every node in the thread each time a draft gained a line. An element that needs it takes
it from its parent with `.composer-clearance`, so every element between it and the chat root has to
carry that class too.

WebKit can lay out that inherited value with an old height, while still reporting the new one, which
left the last reply under the composer. So
[`publishComposerHeight`](../../lib/dom/composer-clearance.ts) also writes the height to each of
those elements, and one that can mount later takes `INHERIT_COMPOSER_HEIGHT` as its inline style.
Check the padding or position itself, not the property's computed value.

This follows the [design backbone](./README.md#principles-product-wide). The change does not
introduce custom wheel inertia, a new scroll engine, or different spring constants.

## Messages behind the composer

The transcript has its own stacking context. A sticky background inside the scroll area
covers the part underneath CoreInput, including the space beside its rounded corners.
The inline dock uses its overlap with the conversation. Arcadia uses the measured height
of the dock so a growing draft stays clear. The native scrollbar and jump button stay
outside that background.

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

The six-line user preview mounts up to six complete blocks per text part. **Show more** renders
the rest. A list or code fence stays intact even when it runs past the visible lines. The
[Arcadia load budget](../perf-journeys.md#arcadia-load-budget) covers a large paste as well as
ordinary opens and switches.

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
- Small nudges, returning near the end and leaving during a reply, by wheel, keyboard and touch.
  `tests/unit/follow-near-end.test.ts` covers the exact edge of the distance.
- Named jump-to-latest behavior and interruption by upward input.
- Nested scrolling, late layout growth, collapsing earlier content, and composer resizing.
- Keyboard PageUp and instant arrival under reduced motion.
- Following at 85% zoom, which also runs in Safari's engine (`--project webkit-zoom`).

The composer in a real thread has its own spec, in Chromium and WebKit: the last reply's actions
stay reachable as a draft grows, shrinks and is resized, the text and caret stay put, and typing
while a reply streams loses nothing.

```bash
bunx playwright test composer-in-thread -c tests/e2e/composer-resize.playwright.config.ts
```

The scroll suite's fixture uses its own minimal layout styles. These checks cover the shared component's
scrolling contract; they do not establish full Arcadia layout, Safari/iOS touch behavior,
physical trackpad feel, or production performance. Validate those in the real app before
changing inertia, anchoring policy, or automatic-follow thresholds.
