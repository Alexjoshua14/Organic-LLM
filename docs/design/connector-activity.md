# Connector activity in chat

An app action shows Organic Agent → Ergon above the action itself. Reads use a neutral
glass surface with no coloured outline or edge. Writes add a pencil icon and a bolder verb because they can change another
workspace. The verb, status icon and status text carry meaning independently of color.

The message renderer groups consecutive actions in one connector card. SDK step markers
leave the group intact. Visible text, reasoning or a different tool break it. The collapsed
card shows up to three actions and gives live calls priority. Details opens the complete
timeline with available titles, result links and error messages. Ticket links use absolute
web URLs supplied by the connector.

The connector header uses the shared large Organic Agent mark. Preparing and running rows
use the shared text shimmer. Running rows also pulse an accent status icon; every row keeps the same neutral rail. The card header reports Running while any call is executing, even if another call
is still preparing. Completed, failed and unconfirmed receipts use static text and icons.

| Motion | Value | Range |
|---|---|---|
| Verb or status settle | 160ms, ease-out | 100–200ms for short functional feedback, following [motion and text timing](./motion-and-text-timing.md) |
| Outgoing status in a crossfade | 120ms, ease-in | Faster than the settle, so the old state clears first |
| Text shimmer | 5s, shared `ShinyText` loop | [Motion and text timing](./motion-and-text-timing.md) |
| Running icon | Shared pulse utility | Active calls only |

Reduced motion leaves the labels and icons in place and disables the
shimmer, pulse and settle. Forced colors also use solid status text. A polite status
region announces the current action without reading every result link.

The timing lives in `components/chat/connector-activity-motion.ts`. The same renderer runs
against synthetic tool parts at `/sandbox/prototypes/connector-activity`. Use **Complete
comment** to watch a grouped action settle, then open **Details** to see the full timeline.
