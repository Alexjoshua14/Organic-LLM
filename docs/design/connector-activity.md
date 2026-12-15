# Connector activity in chat

An app action shows Organic Agent → Ergon above the action itself. Reads use a neutral
glass surface. Writes add an accent edge and a pencil icon because they can change another
workspace. The verb, status icon and status text carry meaning independently of color.

The message renderer groups consecutive actions in one connector card. SDK step markers
leave the group intact. Visible text, reasoning or a different tool break it. The collapsed
card shows up to three actions and gives live calls priority. Details opens the complete
timeline with available titles, result links and error messages. Ticket links use absolute
web URLs supplied by the connector.

| Motion | Value | Range |
|---|---|---|
| Verb or status settle | 160ms, ease-out | 100–200ms for short functional feedback, following [motion and text timing](./motion-and-text-timing.md) |
| Outgoing status in a crossfade | 120ms, ease-in | Faster than the settle, so the old state clears first |

The opacity settle has no delay, translation or layout animation. Reduced-motion preferences
skip it and use the shared Organic Agent mark's reduced-motion behavior. A polite status
region announces the current action without reading every result link.

The timing lives in `components/chat/connector-activity-motion.ts`. The same renderer runs
against synthetic tool parts at `/sandbox/prototypes/connector-activity`. Use **Complete
comment** to watch a grouped action settle, then open **Details** to see the full timeline.
