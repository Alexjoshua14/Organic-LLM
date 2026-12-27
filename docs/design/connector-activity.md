# Connector activity in chat

An app action shows Organic Agent → Ergon above the action itself. Reads use a neutral
glass surface with no coloured outline or edge. Writes add a pencil icon and a bolder verb because they can change another
workspace. The verb, status icon and status text carry meaning independently of color.

One stretch of work is one card, the same way one agent has one card. The first call anchors
it, and step markers, thinking and background lookups between calls stay inside it. Answer text
or another tool's card ends it, so the reply still reads in order.

Collapsed, the card is one sentence: "Found 20 issues, updated COA-12 · Reading COA-12…".
Calls of the same kind share a clause, in the order each kind first appeared:

- Results with ids are counted once, even when two searches return them, so a total can be
  lower than the sum of the steps.
- Up to three tickets are named; more become a count.
- Failed and unconfirmed calls always keep their own clause and never join a total.

Details replaces the sentence with one row per call: titles, result links and error messages.
Ticket links use absolute web URLs supplied by the connector.

Counts use the Flipboard molecule and climb from the number already shown. The final number
holds the width, so the line does not move while it counts. Settled replies do not replay it.

The connector header uses the shared large Organic Agent mark. Preparing and running rows
use the shared text shimmer. Running rows also pulse an accent status icon; every row keeps the same neutral rail. The card header reports Running while any call is executing, even if another call
is still preparing. Completed, failed and unconfirmed receipts use static text and icons.

| Motion | Value | Range |
|---|---|---|
| Live verb or status settle | 160ms, ease-out | 100–200ms for short functional feedback |
| Count | 750ms, linear, Flipboard's default | One count per new result |
| Text shimmer | 5s, shared `ShinyText` loop | [Motion and text timing](./motion-and-text-timing.md) |
| Running icon | Shared pulse utility | Active calls only |

Reduced motion leaves the labels and icons in place and disables the
shimmer, pulse, settle and counting. Forced colors also use solid status text. A polite status
region announces the current action without reading every result link.

The timing lives in `components/chat/connector-activity-motion.ts`. The same renderer runs
against synthetic tool parts at `/sandbox/prototypes/connector-activity`. Use **Next
step** to watch a card build up, and **Complete comment** to watch a grouped action settle, then open **Details** to see the full timeline.
