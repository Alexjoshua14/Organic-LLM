"use client";

import type { AgentDotState } from "./agent-dot-grid";
import type { ActivityGlassByState } from "./activity-mark-glass";
import type { GlassDistortionSettings } from "@/components/design-system/glass-backdrop";
import type { LlmProcessingIntensityTier } from "@/lib/usage/processing-intensity";

import { useRef } from "react";

import { AdaptiveAgentDotGrid } from "./adaptive-agent-dot-grid";
import { AgentDotGrid } from "./agent-dot-grid";
import { activityGlassForState } from "./activity-mark-glass";
import { activityBackgroundFilter, MorphActivityGlass } from "./morph-activity-glass";
import { ORGANIC_HERO_MARK } from "./organic-hero-mark";

import { GlassBackdrop } from "@/components/design-system/glass-backdrop";
import { resolveIntensityTierFromScore } from "@/lib/usage/processing-intensity";
import { cn } from "@/lib/utils";

export type OrganicAgentProps = {
  /** The lab defaults apply at every size. Speak's heavier glass is opt-in. */
  material?: "default" | "hero";
  /** Supplies the default identity label and seed for a named agent. */
  name?: string;
  /**
   * Multiplies each dot's radius before the background is blurred. 1 keeps the original dots;
   * larger values leave more ink in the blurred field, so a big mark reads as solid rather
   * than washed out. Dot spacing and the blur are unchanged.
   */
  dotWeight?: number;
  /**
   * Blur radius (px) of a frosted layer under everything else: it blurs whatever is behind the
   * mark. 0 (default) adds no layer, so other marks are unchanged.
   */
  underlayBlur?: number;
  state?: AgentDotState;
  /**
   * The agent's colour, as a text-colour class (`text-chart-2`). It inks the dots, so the blob
   * itself carries the colour; never tint the tile behind the mark. Defaults to the foreground.
   */
  dotClassName?: string;
  size?: keyof typeof SIZE_CLASS;
  seed?: string;
  label?: string;
  className?: string;
  /** Optional normalized processing intensity (0..1) that modulates glass and spring cadence. */
  intensity?: number;
  /** Optional explicit intensity tier for data-intensity-tier attribute. */
  intensityTier?: LlmProcessingIntensityTier;
  /** Select the original grid for comparisons; auto keeps all adaptive safeguards. */
  renderer?: "auto" | "v0";
  /** Per-state material tuning; the glass always follows the same state as the dots. */
  glassByState?: ActivityGlassByState;
  /** Static refraction of the dot/image layer beneath the cover; on by default for agents. */
  glassDistortion?: boolean;
  /** Bounded strength, frequency and smoothness for optional refraction. */
  glassDistortionSettings?: Partial<GlassDistortionSettings>;
  /** Opt-in prototype profiling group; ordinary marks incur no per-instance timing. */
  performanceId?: string;
  /** Compatibility with existing stored identity images, inside the lower layer. */
  imageUrl?: string | null;
};

const SIZE_CLASS = {
  sm: "size-8",
  md: "size-10",
  lg: "size-14",
  // Stage sizes its docked mark with unlayered CSS. Speak's center size must win at home.
  hero: "!size-[clamp(--spacing(28),calc(100dvh*0.24),--spacing(52))] !rounded-3xl",
} as const;

/** The shared lab and app mark. Size, material and identity are independent. */
export function OrganicAgent(props: OrganicAgentProps) {
  const preset = props.material === "hero" ? ORGANIC_HERO_MARK : undefined;
  const {
    name,
    dotWeight = preset?.dotWeight ?? 1,
    underlayBlur = preset?.underlayBlur ?? 0,
    state = "idle",
    dotClassName,
    size = "md",
    seed = name,
    label = name ? `${name} identity mark` : undefined,
    className,
    intensity,
    intensityTier,
    renderer = "auto",
    glassByState,
    glassDistortion = true,
    glassDistortionSettings,
    performanceId,
    imageUrl,
  } = props;
  const normalizedIntensity =
    intensity !== undefined && Number.isFinite(intensity)
      ? Math.max(0, Math.min(1, Number(intensity.toFixed(3))))
      : undefined;
  const resolvedTier =
    intensityTier ??
    (normalizedIntensity !== undefined
      ? resolveIntensityTierFromScore(normalizedIntensity, { isWorking: state === "working" })
      : undefined);
  const overrides = preset
    ? { [state]: { ...preset.glassByState[state], ...glassByState?.[state] } }
    : glassByState;
  const appearance = activityGlassForState(state, overrides, normalizedIntensity);
  const backdropRef = useRef<HTMLDivElement>(null);
  // Keep React's baseline stable while the cover writes the live spring pose.
  const initialAppearance = useRef(appearance).current;

  return (
    <div
      data-activity-state={state}
      data-intensity={normalizedIntensity !== undefined ? String(normalizedIntensity) : undefined}
      data-intensity-tier={resolvedTier}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={cn(
        "relative isolate shrink-0 overflow-hidden rounded-lg",
        SIZE_CLASS[size],
        className
      )}
      style={{ containerType: "inline-size" }}
      role={label ? "img" : undefined}
    >
      {underlayBlur > 0 ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit]"
          data-activity-layer="underlay"
          style={{
            zIndex: 0,
            backdropFilter: `blur(${underlayBlur}px)`,
            WebkitBackdropFilter: `blur(${underlayBlur}px)`,
          }}
        />
      ) : null}
      <div
        ref={backdropRef}
        className="organic-activity-backdrop pointer-events-none absolute inset-0"
        data-activity-layer="backdrop"
        data-activity-state={state}
        style={{ zIndex: 0, filter: activityBackgroundFilter(initialAppearance) }}
      >
        <GlassBackdrop
          className="absolute inset-0"
          data-activity-layer="base"
          data-activity-state={state}
          distortion={glassDistortion}
          distortionSettings={glassDistortionSettings}
          style={{ zIndex: 0 }}
        >
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- may be file://, data:, or remote
            <img alt="" className="size-full object-cover" src={imageUrl} />
          ) : renderer === "v0" ? (
            <AgentDotGrid
              dotClassName={dotClassName}
              dotWeight={dotWeight}
              intensity={normalizedIntensity}
              seed={seed}
              state={state}
            />
          ) : (
            <AdaptiveAgentDotGrid
              dotClassName={dotClassName}
              dotWeight={dotWeight}
              intensity={normalizedIntensity}
              performanceId={performanceId}
              seed={seed}
              state={state}
            />
          )}
        </GlassBackdrop>
        <div
          aria-hidden
          className="organic-activity-grain pointer-events-none absolute inset-0 rounded-[inherit]"
          data-activity-layer="noise"
          data-activity-state={state}
          style={{ zIndex: 1 }}
        />
      </div>
      <MorphActivityGlass
        appearance={appearance}
        backdropRef={backdropRef}
        performanceId={performanceId}
        state={state}
      />
    </div>
  );
}

export type { AgentDotState };
export type { ActivityGlassAppearance, ActivityGlassByState } from "./activity-mark-glass";
export type { GlassDistortionSettings };
