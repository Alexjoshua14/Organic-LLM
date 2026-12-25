# Arcadia shells

A prototype lab that compares three ways to work with a team of agents in Arcadia. It lives at
`/sandbox/prototypes/arcadia-shell`. Everything in it is simulated: no network, no accounts, no
real conversations. The live Arcadia multiagent view is unchanged, and none of these is chosen yet.

Related code: [`app/sandbox/prototypes/arcadia-shell/`](../../app/sandbox/prototypes/arcadia-shell)
(`_lib/scenes.ts` holds the sample team and trip). The composer is the real
[CoreInput Next](./core-input-next.md).

## The three options

They differ in who you talk to and what the screen is made of, not in styling.

|                       | 01 Presence                           | 02 Roster                                                            | 03 Briefing                              |
| --------------------- | ------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------- |
| The screen is         | One conversation                      | One thread per person                                                | A summary with no thread                 |
| You talk to           | The Orchestrator, who speaks for all  | Whoever is selected                                                  | Whoever's finding is open                |
| Team activity         | One line in the reply, opens in place | Always visible: a rail, or a strip on phones                         | The findings list                        |
| A decision arrives    | Inside the reply                      | In the thread of the person asking, with a marker                    | First, above everything else             |
| Top chrome on a phone | One floating 44px control             | None                                                                 | None                                     |
| Best at               | Everyday use; small teams             | Steering several people at once                                      | Coming back to work that ran without you |
| Costs                 | Individual work takes a tap to see    | The strip takes height above the composer, and about four people fit | Back-and-forth has no natural home       |

## Rules the options share

- **The top belongs to the conversation.** On phones nothing stacks under the app header. Presence
  floats its one control over the transcript; Roster puts recipients above the composer instead.
- **No control for leaving multiagent.** Turning it on or off is a setting, so it takes no room in
  the layout.
- **One composer, always mounted.** Changing layout, scene or recipient keeps the draft.
- **One open question, one marker.** The marker sits on whoever asked. Everyone who is merely
  waiting on them stays quiet.
- **Summaries first.** Activity and findings open in place, one step deep.
- **Colour lives in the agent's dots,** never in a tile behind them. The chart tokens change hue
  between themes, so each agent pairs the two that match (`tone` in `_lib/scenes.ts`). The utility
  is marked important because `.dark .organic-agent-dot-grid` in `styles/globals.css` is unlayered
  and otherwise turns every agent grey in dark mode.
- **Lab tools are not part of a layout.** From `sm` up they are a row above it. On phones they are
  one numbered button in the top right corner. That corner is clear whenever the content fits; a
  longer thread fades out beneath it.

## Research

Each of these was read for this work. The last column is our conclusion, not the source's.

| Source                                                                                                                        | What it says                                                                                              | What we took from it                                                          |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) (Anthropic) | A lead agent delegates to parallel subagents and combines what they return                                | Presence speaks with one voice; a Roster thread opens with the lead's handoff |
| [Introducing ambient agents](https://blog.langchain.com/introducing-ambient-agents/) (LangChain)                              | Agents should ask for attention only to notify, question or review; an inbox collects what is open        | Briefing leads with the question and has no thread                            |
| [Magentic-UI](https://arxiv.org/abs/2507.22358) (abstract)                                                                    | Human involvement can be low-cost through mechanisms such as co-planning, multi-tasking and action guards | A decision is one tap, and can be changed the same way                        |
| [Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) (Nielsen Norman Group)                     | Show the few important things first; what is on the first screen reads as important                       | One line of activity, one open finding                                        |
| [Visibility of system status](https://www.nngroup.com/articles/visibility-system-status/) (Nielsen Norman Group)              | Keep people informed of what is going on                                                                  | Every agent always has a plain status, including when nothing is needed       |
| [The thumb zone](https://www.smashingmagazine.com/2016/09/the-thumb-zone-designing-for-mobile-users/) (Smashing Magazine)     | About half of people hold a phone in one hand and rely on the thumb                                       | Roster's recipients sit directly above the composer                           |
| [Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars) (Apple HIG)                                | Keep tabs visible, few and singly labelled; save badges for critical information                          | Four labelled recipients and a single marker                                  |
| [Target size (enhanced)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) (W3C)                         | Pointer targets of at least 44 by 44 CSS pixels                                                           | The lab's own controls are at least 44px on both axes                         |

## Run it

With the app running, open `/sandbox/prototypes/arcadia-shell`. `?layout=presence|roster|briefing`
and `?scene=start|working|review` select a frame, and the address follows as you switch.

## Capture and check it without a server

`tests/fixtures/arcadia-shell-harness.tsx` renders the lab with the app's real styles. It draws a
stand-in for the floating app header with the same geometry, so the strip at the top of a capture
is that header and not empty space.

```bash
bun run test:composer arcadia-shell.spec.ts --project=chromium
bun run test:composer arcadia-shell.spec.ts --project=webkit
```

WebKit needs system libraries that Playwright does not bundle. On a host without them every test
fails at launch with a list of what is missing. So far the spec has only passed in Chromium.

The spec covers draft and recipient persistence, addressing a teammate in each layout, walking the
sample from start to decision with on-screen buttons, horizontal fit and composer visibility from
320 to 1440 wide, and that no `/api/*` request is made. For images, open the same harness through `buildComponentPage` (see
`tests/e2e/core-input-capture.spec.ts`) and take a screenshot.

The harness does not load Commissioner, which `next/font` supplies in the app. Large headings
render in Satoshi there, so check their line breaks in the running app.
