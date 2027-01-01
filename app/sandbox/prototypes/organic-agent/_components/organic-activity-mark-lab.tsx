"use client";

import type {
  AgentDotState,
  ActivityGlassByState,
  ActivityGlassAppearance,
} from "@/components/agents/organic-agent";
import type { GlassDistortionSettings } from "@/components/design-system/glass-backdrop";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import { ActivityPerformancePanel } from "./activity-performance-panel";

import { OrganicAgent } from "@/components/agents/organic-agent";
import {
  activityGlassForState,
  activityBlurPercent,
  ACTIVITY_GLASS_TINTS,
  ACTIVITY_GLASS_MAX_BLUR,
} from "@/components/agents/activity-mark-glass";
import { glass } from "@/components/design-system/primitives";
import { Switch } from "@/components/design-system/switch";
import {
  GLASS_DISTORTION_BOUNDS,
  GLASS_DISTORTION_DEFAULTS,
} from "@/components/design-system/glass-backdrop";
import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { cn } from "@/lib/utils";

const STATES: { state: AgentDotState; label: string; description: string }[] = [
  { state: "idle", label: "Idle", description: "Soft, independent drift." },
  { state: "working", label: "Working", description: "More energy, faster targets." },
  { state: "waiting", label: "Waiting", description: "A slow, shared breath." },
  { state: "blocked", label: "Blocked", description: "Alternating groups pulse." },
  { state: "complete", label: "Complete", description: "A pulse, then back to rest." },
];
const SIZES = {
  compact: { label: "Compact · 28px", className: "size-7!" },
  card: { label: "Card · 40px", className: "size-10!" },
  large: { label: "Large · 56px", className: "size-14!" },
  inspect: { label: "Inspect · 112px", className: "size-28!" },
} as const;

type PreviewSize = keyof typeof SIZES;
type PreviewMode = "auto" | "v0" | "compare";
const MODES: { value: PreviewMode; label: string }[] = [
  { value: "auto", label: "Adaptive" },
  { value: "v0", label: "Original v0" },
  { value: "compare", label: "Compare" },
];
const BUTTON_CLASS =
  "min-h-10 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const DISTORTION_CONTROLS = [
  { key: "strength", label: "Distortion strength", step: 0.5, unit: "px" },
  { key: "frequency", label: "Noise frequency", step: 0.001, unit: "" },
  { key: "softness", label: "Noise smoothness", step: 0.25, unit: "px" },
] as const;

function MarkPreview({
  state,
  size,
  renderer,
  seed,
  replay,
  glassByState,
  glassDistortion,
  glassDistortionSettings,
}: {
  state: AgentDotState;
  size: PreviewSize;
  renderer: "auto" | "v0";
  seed: string;
  replay: number;
  glassByState: ActivityGlassByState;
  glassDistortion: boolean;
  glassDistortionSettings: GlassDistortionSettings;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const performanceId = `${state}-${renderer}`;
  const [activeRenderer, setActiveRenderer] = useState("Original grid");

  useEffect(() => {
    const element = ref.current;

    if (!element) return;
    const sync = () => {
      setActiveRenderer(
        element.querySelector("[data-dot-renderer]")?.getAttribute("data-dot-renderer") ===
          "physics"
          ? "Physics dots"
          : "Original grid"
      );
    };
    const observer = new MutationObserver(sync);

    observer.observe(element, { childList: true, subtree: true });
    sync();

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="min-w-0" data-performance-preview={performanceId}>
      <div className="flex h-40 items-center justify-center">
        <OrganicAgent
          key={replay}
          className={SIZES[size].className}
          glassByState={glassByState}
          glassDistortion={glassDistortion}
          glassDistortionSettings={glassDistortionSettings}
          performanceId={performanceId}
          label={`${renderer === "auto" ? "Adaptive" : "Original"} ${state} activity mark`}
          renderer={renderer}
          seed={seed}
          state={state}
        />
      </div>
      <p className="pb-3 text-center text-[10px] text-muted-foreground/75">
        {renderer === "auto" ? "Adaptive" : "v0"} · {activeRenderer}
      </p>
    </div>
  );
}

export function OrganicActivityMarkLab() {
  const [size, setSize] = useState<PreviewSize>("large");
  const [mode, setMode] = useState<PreviewMode>("auto");
  const [pattern, setPattern] = useState(0);
  const [replay, setReplay] = useState(0);
  const [transitionReplay, setTransitionReplay] = useState(0);
  const [transitionState, setTransitionState] = useState<AgentDotState>("idle");
  const [glassState, setGlassState] = useState<AgentDotState>("working");
  const [glassByState, setGlassByState] = useState<ActivityGlassByState>({});
  const [glassDistortion, setGlassDistortion] = useState(true);
  const [glassDistortionSettings, setGlassDistortionSettings] = useState(GLASS_DISTORTION_DEFAULTS);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const copyAttempt = useRef(0);
  const previewsRef = useRef<HTMLElement>(null);
  const performanceVariants = useMemo(
    () =>
      STATES.flatMap(({ state, label }) =>
        (mode === "compare" ? ["auto", "v0"] : [mode === "v0" ? "v0" : "auto"]).map((renderer) => ({
          id: `${state}-${renderer}`,
          label: `${label}${mode === "compare" ? (renderer === "auto" ? " · Adaptive" : " · v0") : ""}`,
        }))
      ),
    [mode]
  );
  const glassAppearance = activityGlassForState(glassState, glassByState);
  const blurPercent = Number(activityBlurPercent(glassAppearance.blur).toFixed(2));
  const indent = (value: object) => JSON.stringify(value, null, 2).replace(/\n/g, "\n  ");
  const styleSnippet = `<OrganicAgent
  state=${JSON.stringify(glassState)}
  glassByState={${indent({ [glassState]: glassAppearance })}}
  glassDistortion={${glassDistortion}}
  glassDistortionSettings={${indent(glassDistortionSettings)}}
/>`;
  const copyStyle = async () => {
    const attempt = ++copyAttempt.current;

    try {
      // Invoke directly from the click; Safari requires clipboard writes within user activation.
      await navigator.clipboard.writeText(styleSnippet);
      if (attempt === copyAttempt.current) setCopyStatus("copied");
    } catch {
      if (attempt === copyAttempt.current) setCopyStatus("failed");
    }
  };

  useEffect(() => {
    copyAttempt.current++;
    setCopyStatus("idle");

    return () => {
      copyAttempt.current++;
    };
  }, [glassState, glassByState, glassDistortion, glassDistortionSettings]);
  const seed = `organic-agent-lab-${pattern}`;
  const updateGlass = (appearance: Partial<ActivityGlassAppearance>) => {
    setGlassByState((previous) => ({
      ...previous,
      [glassState]: { ...previous[glassState], ...appearance },
    }));
  };

  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="h-full min-h-0 w-full overflow-y-auto pb-16">
        <PageContentFrame maxWidth="6xl">
          <PageNavBack className="mb-8" href="/sandbox/prototypes">
            ← Prototypes
          </PageNavBack>
          <header className="mb-6">
            <h1 className="font-commissioner text-3xl font-light tracking-tight text-foreground">
              Organic Agent
            </h1>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              ActivityMark in every state. The same dots, seed, and glass, with room to study the
              motion.
            </p>
          </header>

          <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-center gap-3 text-xs text-muted-foreground">
              Size
              <select
                className={cn(
                  glass(),
                  "min-h-10 rounded-lg px-3 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                )}
                value={size}
                onChange={(event) => setSize(event.target.value as PreviewSize)}
              >
                {Object.entries(SIZES).map(([value, option]) => (
                  <option key={value} value={value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <div
              aria-label="Renderer comparison"
              className={cn(glass(), "flex flex-wrap gap-1 rounded-xl p-1")}
              role="group"
            >
              {MODES.map(({ value, label }) => (
                <button
                  key={value}
                  aria-pressed={mode === value}
                  className={cn(BUTTON_CLASS, mode === value && "bg-foreground/8 text-foreground")}
                  type="button"
                  onClick={() => setMode(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                className={BUTTON_CLASS}
                type="button"
                onClick={() => {
                  setReplay((value) => value + 1);
                  if (transitionState === "complete") setTransitionReplay((value) => value + 1);
                }}
              >
                Replay completion
              </button>
              <button
                className={BUTTON_CLASS}
                type="button"
                onClick={() => setPattern((value) => value + 1)}
              >
                New dot pattern
              </button>
            </div>
          </div>

          <section
            aria-label="Glass by state"
            className={cn(glass(), "mb-5 rounded-2xl px-3 py-3")}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 className="text-xs font-medium text-foreground">Glass by state</h2>
              <label className="min-w-0">
                <span className="sr-only">State to tune</span>
                <select
                  className={cn(
                    glass({ chip: true }),
                    "min-h-8 rounded-lg px-2 text-[11px] text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                  )}
                  value={glassState}
                  onChange={(event) => setGlassState(event.target.value as AgentDotState)}
                >
                  {STATES.map(({ state, label }) => (
                    <option key={state} value={state}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <Switch
                classNames={{ label: "text-[11px] text-muted-foreground" }}
                isSelected={glassDistortion}
                onValueChange={setGlassDistortion}
              >
                Distortion
              </Switch>
              <button
                aria-label={`Reset ${glassState} glass`}
                className={cn(BUTTON_CLASS, "ml-auto min-h-8 px-2 text-[11px]")}
                type="button"
                onClick={() =>
                  setGlassByState((previous) => {
                    const next = { ...previous };

                    delete next[glassState];

                    return next;
                  })
                }
              >
                Reset
              </button>
              <button
                className={cn(
                  BUTTON_CLASS,
                  "flex min-h-8 min-w-24 items-center justify-center gap-1.5 px-2 text-[11px]"
                )}
                type="button"
                onClick={copyStyle}
              >
                {copyStatus === "copied" ? (
                  <Check aria-hidden className="size-3" />
                ) : (
                  <Copy aria-hidden className="size-3" />
                )}
                {copyStatus === "copied" ? "Copied" : "Copy style"}
              </button>
              <span aria-live="polite" className="sr-only">
                {copyStatus === "copied"
                  ? "Style copied to clipboard"
                  : copyStatus === "failed"
                    ? "Clipboard unavailable"
                    : ""}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-2 items-center gap-x-4 gap-y-2 md:grid-cols-4">
              <label className="min-w-0 text-[11px] text-muted-foreground">
                <span className="flex items-center justify-between gap-2">
                  Opacity
                  <span className="tabular-nums text-foreground">
                    {Math.round(glassAppearance.opacity * 100)}%
                  </span>
                </span>
                <input
                  className="mt-1 h-8 w-full cursor-pointer accent-accent sm:h-6"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={glassAppearance.opacity}
                  onChange={(event) => updateGlass({ opacity: Number(event.target.value) })}
                />
              </label>
              <label className="min-w-0 text-[11px] text-muted-foreground">
                <span className="flex items-center justify-between gap-2">
                  Backdrop blur
                  <span className="tabular-nums text-foreground">
                    {blurPercent}%
                  </span>
                </span>
                <input
                  className="mt-1 h-8 w-full cursor-pointer accent-accent sm:h-6"
                  type="range"
                  min="0"
                  max={ACTIVITY_GLASS_MAX_BLUR}
                  aria-valuetext={`${blurPercent}% of mark width`}
                  step="0.25"
                  value={glassAppearance.blur}
                  onChange={(event) => updateGlass({ blur: Number(event.target.value) })}
                />
              </label>
              <label className="min-w-0 text-[11px] text-muted-foreground">
                <span className="flex items-center justify-between gap-2">
                  Brightness
                  <span className="tabular-nums text-foreground">
                    {Math.round(glassAppearance.brightness * 100)}%
                  </span>
                </span>
                <input
                  className="mt-1 h-8 w-full cursor-pointer accent-accent sm:h-6"
                  type="range"
                  min="0"
                  max="2"
                  step="0.01"
                  value={glassAppearance.brightness}
                  onChange={(event) => updateGlass({ brightness: Number(event.target.value) })}
                />
              </label>
              <label className="min-w-0 text-[11px] text-muted-foreground">
                Color tint
                <select
                  className={cn(
                    glass({ chip: true }),
                    "mt-1 min-h-8 w-full rounded-lg px-2 text-[11px] text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                  )}
                  value={glassAppearance.tint}
                  onChange={(event) => updateGlass({ tint: event.target.value })}
                >
                  <option value={ACTIVITY_GLASS_TINTS.neutral}>Neutral</option>
                  <option value={ACTIVITY_GLASS_TINTS.organic}>Organic green</option>
                  <option value={ACTIVITY_GLASS_TINTS.amber}>Warm amber</option>
                </select>
              </label>
            </div>
            {glassDistortion ? (
              <div className="mt-2 grid grid-cols-2 items-center gap-x-4 gap-y-2 border-t border-border/30 pt-2 md:grid-cols-3">
                {DISTORTION_CONTROLS.map(({ key, label, step, unit }) => (
                  <label key={key} className="min-w-0 text-[11px] text-muted-foreground">
                    <span className="flex items-center justify-between gap-2">
                      {label}
                      <span className="tabular-nums text-foreground">
                        {key === "frequency"
                          ? glassDistortionSettings[key].toFixed(3)
                          : glassDistortionSettings[key]}
                        {unit}
                      </span>
                    </span>
                    <input
                      aria-label={label}
                      className="mt-1 h-8 w-full cursor-pointer accent-accent sm:h-6"
                      type="range"
                      min={GLASS_DISTORTION_BOUNDS[key][0]}
                      max={GLASS_DISTORTION_BOUNDS[key][1]}
                      step={step}
                      value={glassDistortionSettings[key]}
                      onChange={(event) =>
                        setGlassDistortionSettings((previous) => ({
                          ...previous,
                          [key]: Number(event.target.value),
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            ) : null}
            {copyStatus === "failed" ? (
              <label className="mt-2 block text-[11px] text-muted-foreground">
                Clipboard unavailable. Select and copy the style below.
                <textarea
                  aria-label="Style to copy"
                  className={cn(
                    glass({ chip: true }),
                    "mt-1 h-40 w-full resize-y rounded-lg p-2 font-mono text-[11px] text-foreground"
                  )}
                  readOnly
                  value={styleSnippet}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            ) : null}
          </section>

          <section
            ref={previewsRef}
            aria-label="All activity states"
            className={cn(
              glass(),
              "grid grid-cols-2 gap-px overflow-hidden rounded-2xl sm:grid-cols-3 lg:grid-cols-5"
            )}
          >
            {STATES.map(({ state, label, description }) => (
              <div key={state} className="min-w-0 px-3 pt-4">
                <h2 className="text-center text-sm font-medium text-foreground">{label}</h2>
                <MarkPreview
                  glassByState={glassByState}
                  glassDistortion={glassDistortion}
                  glassDistortionSettings={glassDistortionSettings}
                  renderer={mode === "v0" ? "v0" : "auto"}
                  replay={state === "complete" ? replay : 0}
                  seed={seed}
                  size={size}
                  state={state}
                />
                {mode === "compare" && (
                  <div className="border-t border-border/40">
                    <MarkPreview
                      glassByState={glassByState}
                      glassDistortion={glassDistortion}
                      glassDistortionSettings={glassDistortionSettings}
                      renderer="v0"
                      replay={state === "complete" ? replay : 0}
                      seed={seed}
                      size={size}
                      state={state}
                    />
                  </div>
                )}
                <p className="min-h-12 text-center text-xs leading-relaxed text-muted-foreground">
                  {description}
                </p>
              </div>
            ))}
          </section>
          <ActivityPerformancePanel
            key={`${mode}-${size}-${pattern}-${glassDistortion}-${glassDistortionSettings.strength}-${glassDistortionSettings.frequency}-${glassDistortionSettings.softness}`}
            previewRef={previewsRef}
            variants={performanceVariants}
          />
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Adaptive uses physics when possible. Reduced Motion, Lightweight Mode, or sustained
            performance pressure keep the original grid.
          </p>

          <section
            aria-labelledby="transitions-title"
            className="mt-10 border-t border-border/50 pt-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="transitions-title" className="text-sm font-medium text-foreground">
                  State transitions
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Change state while the mark keeps moving.
                </p>
              </div>
              <div aria-label="Transition state" className="flex flex-wrap gap-1" role="group">
                {STATES.map(({ state, label }) => (
                  <button
                    key={state}
                    aria-pressed={transitionState === state}
                    className={cn(
                      BUTTON_CLASS,
                      transitionState === state && "bg-foreground/8 text-foreground"
                    )}
                    type="button"
                    onClick={() => {
                      if (state === "complete" && transitionState === "complete")
                        setTransitionReplay((value) => value + 1);
                      setTransitionState(state);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className={cn("grid", mode === "compare" ? "grid-cols-2" : "grid-cols-1")}>
              <MarkPreview
                glassByState={glassByState}
                glassDistortion={glassDistortion}
                glassDistortionSettings={glassDistortionSettings}
                renderer={mode === "v0" ? "v0" : "auto"}
                replay={transitionReplay}
                seed={seed}
                size={size}
                state={transitionState}
              />
              {mode === "compare" && (
                <MarkPreview
                  glassByState={glassByState}
                  glassDistortion={glassDistortion}
                  glassDistortionSettings={glassDistortionSettings}
                  renderer="v0"
                  replay={transitionReplay}
                  seed={seed}
                  size={size}
                  state={transitionState}
                />
              )}
            </div>
          </section>
        </PageContentFrame>
      </div>
    </Page>
  );
}
