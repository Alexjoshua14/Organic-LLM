# CoreInput Next

CoreInput Next is the composer designed in the CoreInput lab's **Next** view
(`/sandbox/prototypes/core-input?view=editor`). Since COA-934 it is **Arcadia's default
composer**. Main chat, Aion, Rabbit Holes and Jev Stage keep the classic layout.

Next is a *presentation* of the shipped `CoreInput`, not a second composer:
`<CoreInput presentation="next" />`. Every behaviour Arcadia relies on stays in that one
component: submit-key setting, recipient roster and send target, voice, the send queue, settings
cookie hydration, the context budget (compaction) meter, attachments, thread references,
`/btw`, thread tuning and app slash commands.

**Related code**

- Switch: `presentation` in [`core-input.tsx`](../../components/chat/core-input/core-input.tsx);
  Arcadia picks it in [`chat.tsx`](../../components/chat/chat.tsx).
- Fallback setting: `classicArcadiaComposer` in
  [`userSettings.ts`](../../lib/schemas/userSettings.ts), mirrored to the `core_input` cookie
  (flag bit 4, value 16; bit 3 is the Arcadia multiagent default) so the first paint matches hydration
  ([`settings-cookie.ts`](../../lib/core-input/settings-cookie.ts)).
- Pickers: [`composer-picker.tsx`](../../components/chat/core-input/controls/composer-picker.tsx).
- Lab: [`editor-stage.tsx`](../../app/sandbox/prototypes/core-input/_components/editor-prototype/editor-stage.tsx).

## What Next changes

| | Classic | Next |
|---|---|---|
| Layout | Full footer when wide, compact row when narrow | Compact row at every width ([compact reflow](./core-input-compact-reflow.md)) |
| Settings | Toolbar when wide, floating panel when narrow | Shell-anchored popover at every width |
| Context budget | Corner badge when wide | Inside the settings panel |
| Speech-friendly | Footer chip when wide | In the settings panel (every condensed composer now shows it there, so a saved "on" is always visible) |
| Lumen rim | Breathes while memory is on; nothing when off | Memory on: the same breathing rim. Memory off: lit on focus, and on hover in dark (`editor-focus-lumen`) |

## Opening settings

Arcadia pins the composer to the bottom of the thread. Growing its layout to fit settings
moves the editor and the button under the pointer. Both Next surfaces therefore use the
compact composer's non-modal [options popover](../../components/chat/core-input/core-input-options.tsx).
The panel opens above the shell in both places. The shell covers the bottom of the glass by
half its compact padding, the same [overlap](../../components/chat/core-input/panel-placement.ts)
as the slash menu. The panel stays in its own slot so the shell's backdrop filter leaves its
blur intact. From `sm` up it aligns to the composer's start and is never wider than it. Below
`sm` it centers over the composer, stepped in from the shell's rounded corners. It scrolls
internally on short screens, and its bottom padding makes up for the few pixels under the shell.
A long draft scrolls sooner on short viewports, stopping on a whole line, so opening settings
leaves the first row usable. The panel goes below only when a whole first row with its padding no
longer fits above and there is more room below. Classic keeps Radix's own collision handling.

Settings and the slash menu share that place, so typing a command closes settings and leaves the
caret where it is.

A click or tap on Options keeps a focused draft and its selection intact. Opening from the
keyboard focuses the panel. Tab reaches the first control. Escape closes a nested picker first,
then the panel and returns focus to Options. Escape from a focused draft leaves the caret there.

`bun run test:composer --project chromium --grep "Next options|Product story|slash command"`
checks the real editor, shell, action buttons and lab tools in both themes without an app server.
It also resizes an open panel across `sm`, exercises a short landscape window and checks that
Product stories leave saved preferences alone and call no API. The page it builds loads every
stylesheet the components import, so its screenshots match the app.

## Component workbench

The Product tab of the CoreInput lab (`/sandbox/prototypes/core-input`) is the workbench for this
component: named, linkable stories for Next and Classic at phone, tablet and desktop widths. A
story mounts the shipped `CoreInput` with `labPreview`, which leaves out threads, saved
preferences, thread references and draft routing, and always shows the fullest settings panel.

## Model and effort pickers

Both layouts use `ComposerPicker`, a non-modal menu (`DropdownMenu modal={false}`, radio group).
It replaced Radix `Select` because `Select` is always modal. Each open locked page scroll, hid
the rest of the page from assistive tech, trapped focus, and re-rendered every option, all
between the press and the list appearing.

Measured in headless Chromium on the Raspberry Pi 5 with the whole composer
([`core-input-selector-latency.spec.ts`](../../tests/e2e/core-input-selector-latency.spec.ts),
median of five, press to second painted frame):

| | Radix Select | ComposerPicker |
|---|---|---|
| Model | 110 ms (first open 254 ms) | about 50 ms (first open about 80 ms) |
| Effort | 62 ms (first open 291 ms) | about 30 ms |

The spec fails above 90 ms per picker. The trigger announces its choice ("Model: Auto"), and the
menu keeps arrow keys, typeahead, Escape and focus return. It opens on the current choice. A mouse
opens it on press; touch and pen open it on the tap, so a finger starting a scroll never opens it.
Hover and open answer through Lumen, not a fill.

Open question for the owner: the picker halves are `h-8` (32px), below the 44px touch target
(`min-h-11`). That predates COA-934; raising it is a token decision.

## Switching back

Settings → Labs → *Classic Arcadia composer* turns Next off for Arcadia without a deploy.
To remove Next entirely, drop the `presentation` prop in `chat.tsx`; nothing else depends on it.

## Promote recipe (lab → production)

1. Capture the current composer first. `tests/e2e/core-input-capture.spec.ts` renders the
   shipped CoreInput from a harness, with synthetic text, at phone and desktop, light and dark:
   `CAPTURE_DIR=<dir> CAPTURE_PREFIX=legacy bun run test:composer --project chromium --grep capture`
   (`CAPTURE_QUERY=presentation=next` for Next).
2. Port lab changes into `CoreInput` behind `presentation`, never by mounting the lab's
   `RichComposer`: it has no queue, send target, real voice, cookie hydration, budget meter,
   thread references or app commands.
3. Lab-only values become tokens before they ship ([design backbone](../../.agents/rules/design-backbone.md) 10).
4. Run `bun run test:composer --project chromium` (reflow and picker latency), the CoreInput
   unit and integration tests, and design-guard.

## Not in Next yet

The lab's Next view also has formatting tools (bold, inline code, code block), a Markdown-source
mode with a restorable snapshot, and a simulated voice state. Production already has the
rich-text editor, slash commands and real voice. The formatting toolbar and source mode stay in
the lab until the owner decides where they live in production.
