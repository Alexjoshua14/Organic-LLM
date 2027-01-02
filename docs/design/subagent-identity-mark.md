# Subagent identity mark

The empty identity slot in full and compact Arcadia cards uses a locally isolated,
layered mark. Existing stored identity images render inside the same lower layer,
with the glass cover above them as well.
These are the first three layers of the user-directed redesign; further layers are pending.

- **z-0:** a full-size HTML layer containing an adaptive full-size SVG with 18
  dots in six rows: 1, 3, 5, 5, 3, 1 (or the existing identity image when present).
- **z-1:** a subtle static monochrome noise layer, reusing Organic Glass Frost's
  tiled SVG texture at .05 opacity (.07 in dark mode). It has no animation loop.
- **z-2:** a full-cover, absolutely positioned `glass()` surface. Material alpha,
  blur, brightness, and tint follow the same owner state as the dots. It retains the primitive's
  border, saturation, theme colors, and accessibility fallbacks.

Dots and noise share an owned background group at z-0; inside it they retain their
local z-0/z-1 order. The cover is a sibling at z-2 and always renders last, above both.
The cover's material spring writes one regular CSS blur/brightness/saturation filter
onto the whole background group. This includes both the SVG dots (or identity image)
and the noise in the same pass, avoiding differences in nested backdrop sampling in
Safari and Chrome. The cover retains `glass()` for tint and border, with its own
backdrop filter disabled so the background is not blurred twice.
Noise is hidden under reduced transparency or
increased contrast and adds no per-frame JavaScript; its raster/compositing cost is
not covered by the CPU spring benchmark.

[`OrganicAgent`](../../components/agents/organic-agent.tsx) owns the stack for the
app and both labs. Import it directly. A `name` supplies an identity label and default
seed. An explicit `label` or `seed` takes precedence.

```tsx
import { OrganicAgent } from "@/components/agents/organic-agent";

<OrganicAgent state="working" size="md" seed="researcher" />;
```

Use `sm`, `md`, `lg` or `hero` to select the size. A `className` can set the dimensions.
The mobile multiagent board overrides the mark to 64px; its condensed row uses
56px marks in 192px cards, leaving a partial next card as the scroll cue. Desktop
board marks remain 50px.
Marks with a name or label have image semantics. The rest are decorative.
Callers do not need to mount filters, schedule animation, or arrange layers.
`renderer="v0"` selects the original grid for lab comparisons; the default `"auto"`
retains all preference and performance safeguards.

## Colour lives in the dots

The dots form the blob, and the blob is the agent. An agent's colour inks its dots through
`dotClassName`, a text-colour token class (`text-chart-2`, `text-accent`), on
`OrganicAgent`. Never tint the tile, a wrapper or the `className`
background behind a mark: that leaves a grey blob on a coloured square. Leave the glass cover,
its tint and the blur as they are; the light blur is what turns the dots into one body.
Without `dotClassName` the dots use the foreground, so existing marks are unchanged. A toned
grid carries `data-dot-tone`, which exempts it from the dark-mode foreground lift.

## Glass follows the owner state

`OrganicAgent` sends its single `state` to both the dot renderer and the glass
cover in the same render. There is no separate glass state or state-change timer.
The top cover stays mounted at z-2 across state and renderer changes; its material
comes from `components/agents/activity-mark-glass.ts`.

| State    | Material opacity | Blur at 64px | Share of width | Brightness | Tint                                 |
| -------- | ---------------- | ------------ | -------------- | ---------- | ------------------------------------ |
| idle     | 50%              | 4.25px       | 6.64%          | 115%       | Theme neutral                        |
| working  | 28%              | 5px          | 7.81%          | 175%       | Theme neutral with 8% Organic accent |
| waiting  | 67%              | 4.25px       | 6.64%          | 170%       | Theme neutral                        |
| blocked  | 10%              | 5.5px        | 8.59%          | 200%       | Theme neutral with 8% warm amber     |
| complete | 25%              | 5.5px        | 8.59%          | 155%       | Theme neutral                        |

Opacity controls the material fill. Brightness affects the dots and grain below the cover.
The cover writes the owned group's `filter` directly from each spring pose (blur
and brightness), with saturation 1.12 matching `glass()`. The SSR baseline uses the
same explicit filter, without relying on dynamic Tailwind filter variables. A
standalone `MorphActivityGlass` without an owned-background ref retains its ordinary
prefixed/unprefixed backdrop-filter path. Reduced transparency or increased contrast
disables the group filter as well as the primitive's backdrop filter.
The optional `glassByState` prop overrides individual fields for a state. This example
sets the waiting blur to 6.25% of the mark's width.

```tsx
<OrganicAgent
  state="waiting"
  glassByState={{ waiting: { opacity: 0.3, blur: 4, brightness: 1, tint: "var(--background)" } }}
/>
```

Material alpha is bounded to 0–1, blur to 0–14 at the reference size and brightness to 0–2.
Non-finite values and empty tint fall back to that state's defaults. Tint accepts
a CSS color and follows state selection directly. These bounds apply to actual
spring positions as well as targets.

`MorphActivityGlass` owns one material-only `GlassMorphPhysics` instance using the
existing package's scalar `solveSpring`; the layout hook accepts geometry only.
Blur, alpha, and brightness spring together without per-frame React renders or
CSS transitions competing with the solver. Retargeting preserves velocity.
The critically damped spring uses stiffness 400, damping 40, mass 1, precision .001:
most of the transition happens within roughly 250ms, then quietly settles. Integration
uses the same bounded 50ms frames and 1/120-second maximum substeps as the dots.
The shared page-level scheduler includes cover DOM writes in its health budget;
settled covers unregister entirely. Offscreen and hidden-tab work pauses. Reduced
motion, Lightweight Mode, unsupported APIs, preference-read failures, or a latched
scheduler failure apply the target immediately. The primitive's reduced-transparency
and high-contrast CSS rules still override the material and disable backdrop filters.
Interpolating blur can add GPU/compositing work that the CPU health budget cannot
attribute or measure directly; the prototype bench exposes the measurable costs.
The bench shows blur as a percentage of width, from 0% through 21.875%. Copied JSX uses
the original reference values. Both targets and spring positions use the same bound. Physics component modules opt into Next's
`// @refresh reset` during development: code edits dispose/remount their spring
instances rather than preserving hook state from an older effect dependency list.
Normal runtime state changes preserve velocity and mounted cover identity.

The shared `AgentDotSurface` includes a transparent rectangle that spans the SVG
viewBox. This keeps the drawing bounds at the tile edges as the outer circles move.
When the bounds end inside the glow, [a partial WebKit repaint](https://bugs.webkit.org/show_bug.cgi?id=322424)
can leave a straight seam through the blur. The rectangle adds no ink, stroke,
animated property or frame callback. The rounded glass is the only rim.

Both renderers draw native SVG circles under a single glass cover. Embedding
another glass surface in each circle washed out the light Working state in Chromium
as the mark grew. WebKit showed the underlying ink. The browser tests check the
rendered contrast at card and Stage sizes as well as the computed filter.
At scale 1, opacity is .75. The same size variance drives opacity
piecewise toward .4 at scale .65 and .95 at scale 1.35, clamped at those limits.
Keyframes pass through scale 1 when changing sides of that curve, keeping opacity
linked correctly between targets as well as at the targets themselves.
The reference radius is 2 in a 40×40 viewBox; the layer fills its container at any card size.
Starting sizes combine a gentle radial bias (edge scale .84, center lift up to .26)
with ±.065 soft noise. The stable `seed` keeps SSR and hydration identical and gives
each agent its own pattern. Initial opacity follows initial size. Motion varies around
each dot's individual resting size, with final scales clamped to .65–1.35; the center
bias persists across cycles and after completion rather than returning to a rigid grid.
Both dot renderers use a brighter near-white in dark mode, with a static .65px white
highlight at .18 alpha beneath the glass. This small contrast lift leaves the linked
size/opacity values unchanged and adds no animation loop. Reduced transparency or
increased contrast removes the highlight filter.

Arcadia captures an `activitySeed` when a roster slot or board worker is created:
a deterministic hash of its ID, name, role, purpose (`blurb`), and initial goal.
Live assignments, progress, status, and model changes retain that seed. Full and
compact cards pass the same seed to the mark, so rerenders and layout remounts keep
the same starting pattern, including for agents that share a display name. Existing
agents without a seed acquire one on their first board merge; cards use the agent ID
until then. The hash is computed without random values during render, preserving
server/client agreement. The explicit lab seeds still support controlled comparisons.

## V0 fallback motion API

`OrganicAgent` passes its `state` to the dot grid.

| Verb       | Behavior                                        | Approved timing and amplitude                    |
| ---------- | ----------------------------------------------- | ------------------------------------------------ |
| `idle`     | Independent smooth random size jitter           | ±5–15%; 12–20s per eight-target cycle            |
| `working`  | Faster, larger independent jitter               | ±20–35%; 4.8–7.2s per eight-target cycle         |
| `waiting`  | Shared slow breathing                           | ±10%; 5s cycle                                   |
| `blocked`  | Alternating dot groups pulse with pauses        | ±18%; 3.6s cycle                                 |
| `complete` | Center-out pulse, then individual resting sizes | +28%; 400ms, 20ms stagger per grid-cell distance |

The first four verbs repeat. Randomized verbs resample every cycle. All keyframe
segments use `cubic-bezier(0.4, 0, 0.2, 1)`; state changes begin at the current painted
size and opacity. Arcadia maps `done` to `complete`; `waiting` is available for later callers.

The shape and size/opacity contract come from the user's grid and motion brief.
Organic's [presence guidance](../organic-presence.md) supplies the slow ambient cadence;
the [motion backbone](./motion-and-text-timing.md) supplies brief functional feedback
and reduced-motion behavior. Continuous breathing is ambient motion, not an interaction
delay. Timing constants live alongside the effect in `agent-dot-grid-motion.ts`.

Native Web Animations update transform and opacity without per-frame React renders.
Offscreen or backgrounded marks pause. State changes and unmount cancel old animations
and remove listeners. Reduced motion renders static dots with their soft starting sizes and responds to preference
changes; browsers without Web Animations retain the same static SVG. Glass also inherits
the primitive's existing reduced-transparency and contrast fallbacks.

Card names and textual status remain the accessible source of agent identity and state;
the animated SVG and glass cover are decorative.

## Independent physics dots

`OrganicAgent` now selects its renderer through `AdaptiveAgentDotGrid`.
Server output and the first client render use the v0 grid. Eligible clients load the
physics renderer lazily; callers keep the same public props and the glass stays on top.
The original v0 snapshot remains at Git tag `OrganicAgent-v0`.

Each `PhysicsDot` owns one `DotMorphPhysics` instance with independent x/y offset,
scale, targets, and persistent velocities. It uses the package's `solveSpring` core;
the HTML layout hook is not appropriate for tiny SVG dots. One page-level scheduler
drives all visible instances. Transform and opacity updates avoid width/height layout
and per-frame React renders. Opacity is calculated from each actual spring size.

Physics uses the same five verbs and center-biased resting sizes. Idle retargets every
1.5–2.5s with ±5–15% size variance and at most .2 viewBox units of movement. Working
retargets every .6–.9s with ±20–35% variance and at most .5 units of movement. Waiting
follows a ±10%, 5s breathing target; blocked alternates groups on a 3.6s period. Complete
pulses toward +28% for 160ms with a 20ms/cell center-out stagger, then springs to each
resting size and unregisters when settled. All scale/offset limits apply to actual
positions, not just targets. Springs integrate in steps no larger than 1/120 second
and consume at most 50ms per delivered frame to keep stalls numerically stable.
State changes keep velocity; offscreen and hidden-tab work pauses.

The v0 renderer is selected for reduced motion (static), Lightweight Mode, unsupported
capabilities, chunk/render/initialization errors, and sustained performance pressure.
Lightweight Mode is in quick settings and Settings → Appearance, defaults off, and
uses the existing browser-local settings cache/event path. The Supabase settings
persistence functions remain stubs, so this preference does not currently sync accounts
across devices. Same-tab and cross-tab changes take effect immediately.

Performance constants live in `dot-physics-scheduler.ts`: ignore the first 750ms after
activation/resume; evaluate 2s windows; degrade after two consecutive windows with RAF
cadence below 30fps or average combined physics/DOM-write work above 4ms per frame.
The budget is shared across marks, excludes hidden/offscreen time, and latches across
the page until reload to prevent repeated upgrades. Local renderer failure also stays
in fallback for that mounted mark. A short load/resize stall does not trigger degradation.
RAF cadence is a proxy for rendering pressure; it does not measure compositor-presented
frames or battery use. The fallback retains the shared glass material.

Run `NODE_ENV=production bun scripts/benchmark-agent-dot-physics.ts` for CPU integration
measurements. Three M1 Pro runs measured p95 .0055–.0392ms for one mark (18 dots) and
.0098–.0720ms for five marks (90 dots), against a 16.7ms 60Hz frame budget. This supports
the CPU feasibility of independent springs; it is not a browser/mobile rendering or
battery benchmark. Browser/computer-use verification has not been performed.

See the [technical decision](../architecture/decisions/20261010-activity-mark-physics-and-fallback.md).

## Prototype bench

Open `/sandbox/prototypes/organic-agent` (also listed in the prototype gallery).
All five states use the same resting pattern for comparison. Choose a 28, 40, 56,
or 112px preview; compare adaptive and v0 rendering; replay completion; or generate
a new seed. Each preview reports the renderer actually mounted, including fallback.
The separate transition preview keeps the same instances and velocity as its state
changes; selecting Complete again intentionally restarts that pulse. Controls stay
local to the bench and never rewrite user preferences or bypass reduced motion.
**Glass by state** is an always-visible compact glass strip directly after the size,
renderer, replay, and pattern controls, above the state previews and performance panel.
Its header contains the selected state, the global **Distortion** switch, reset,
and **Copy style**;
the material controls share a row
on wider screens and two columns on narrow screens. Tune opacity, backdrop blur,
brightness, and tint for a selected state. All
matching previews, including v0 and the transition preview, use that same material
map without restarting the dots. Reset restores only the selected state's defaults.
Agent refraction is on by default and uses the shared
[`GlassBackdrop`](./glass-distortion.md) source filter below the diffused noise and
cover. Toggling resets performance samples without restarting the dot instances.
Enabling distortion reveals strength, noise frequency, and noise smoothness controls.
**Copy style** copies the selected state's complete material and the global distortion
configuration as ready-to-paste `OrganicAgent` JSX. It includes the state,
opacity, blur, brightness, tint, distortion enabled flag, and all three distortion
settings. Clipboard writes run directly from the click; unavailable/denied clipboard
access reveals selectable source text. Editing a control clears the copied feedback.

The performance panel immediately below the state previews samples every 500ms and
keeps 40 sampling windows (about 20 seconds) of frame-rate, p95 frame-interval,
combined animation-JS, and frame-budget history.
All four graphs remain side by side even at phone widths; compact metric rows and
per-preview relative-cost bars preserve the same measurements in a smaller panel.
It uses the device's actual RAF cadence, with a selectable target of 30/60/90/120fps
(60 by default), rather than assuming the display runs at 60Hz. Target FPS sets the
frame budget to 1000/FPS milliseconds and both cadence/interval guides. The FPS
graph has dotted horizontal guides at the target and ±5% (57/60/63fps at 60fps),
with a faint band between the outer guides. Its scale focuses near the target but
expands to include all measured dips or higher refresh rates. This is a visual
tolerance band; it does not change the scheduler's performance thresholds. **JS budget
used** divides measured animation-JS p95 by that budget: 18ms at 60fps is 108%.
It is not clamped at 100%; changing the target rescales recorded history without
discarding measurements. It describes the measured spring/DOM workload, not total
rendering utilization or GPU headroom. RAF intervals include pacing/idle time and
are deliberately not used as processing duration. The animation-JS guide is 4ms;
the automatic fallback uses **mean** update cost across two poor health windows, while this chart
shows p95. Long tasks (at least 50ms) are counted when the browser supports that API;
unsupported measurement is shown explicitly. Hidden-tab gaps are excluded.
Frame-interval p95 uses nearest rank (`ceil(.95 * N)`) over **raw RAF timestamp
differences since the previous sampling publication**, including missed-frame gaps. The
panel publishes on the first delivered RAF at least 500ms after the last publication;
this interval can stretch under load, and the actual observed span is displayed.
The first callback after mount/resume establishes the baseline and is not a sample.
The panel displays the raw interval count/observed span and rounds the final p95 to
.001ms for display; it never averages percentile summaries or substitutes a target frame time.
RAF cadence is still a proxy rather than compositor-presented frame or rendering
duration measurement. Tests exercise 16ms intervals with 50ms missed-frame gaps,
120Hz intervals, hidden-tab resumption, and target changes independent of observed
cadence. Both chart and percentage read the original unrounded timing summaries.

Opt-in `performanceId` tags group independent dots and cover updates into one CPU
sample per active frame per preview. The table reports mean/p95 costs, sample counts,
actual mounted renderer, and relative p95 bars. v0 native animation is unmeasured;
only any glass-transition JavaScript is attributed to that variant. Missing samples
stay unknown rather than becoming fabricated zeros. Profiling is local to the bench,
has Pause/Clear controls, resets when size/renderer/pattern changes, and adds no
per-instance timing to production marks unless a metrics subscriber is present.
The transition preview participates in combined page cost but has no table group.
These readings include profiling overhead and DOM writes, exclude browser rendering,
GPU blur/compositing and battery, and do not give per-variant rendered FPS. Comparing
GPU/rendering cost still requires isolating a variant with browser profiling.

The bench follows the existing LLM-states catalog's production-component fixtures,
the glass lab's paired comparison pattern, and the design backbone's reserved-space
and reduced-motion rules. Its quiet background keeps attention on the mark itself.

## Responsive blur and size

The full card in Subagent Lab’s stacked layout anchors the presets at 64px. Its **Desktop**
caption describes the sample card width. The mark follows the viewport breakpoint and
measures 50px on wide screens. Every mark establishes its
own inline-size container. The owned background uses the current spring value in
container width units (`cqw`), so an idle mark at 32px, 64px or 256px blurs by
2.125px, 4.25px or 17px respectively. CSS also resolves intermediate widths during
layout animation. A transform scales the composed result. Neither case needs a
resize observer, a second animation loop or a remount.

The same [component](../../components/agents/organic-agent.tsx) accepts `dotClassName`,
`dotWeight`, `glassByState`, `imageUrl`, intensity and refraction settings.
`size="hero"` changes dimensions and corners. `material="hero"` explicitly opts into
Speak’s heavier dots, lighter cover and underlay. That underlay frosts the page behind
the mark. The dots and grain still pass through a single filter. Per-state overrides
retain the other fields of the selected material.

Jev uses the Subagent Lab material at every size, including the home view. The startup
and welcome artwork supply their own blur through `activityBlurAtWidth`, which converts
an art-directed radius to the same reference width.
