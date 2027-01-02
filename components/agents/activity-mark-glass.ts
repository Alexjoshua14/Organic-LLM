import type { AgentDotState } from "./agent-dot-grid-motion";

export type ActivityGlassAppearance = {
  /** Material alpha; the backdrop filter itself stays fully active. */
  opacity: number;
  /** Blur in pixels at the Subagent Lab reference width, bounded to 0–14. */
  blur: number;
  /** Brightness of the layers behind the cover; 1 is the unchanged baseline. */
  brightness: number;
  /** Any CSS color, including theme variables or color-mix(). */
  tint: string;
  /** Optional backdrop saturation multiplier when modulated by live intensity. */
  saturation?: number;
};
export type ActivityGlassByState = Partial<Record<AgentDotState, Partial<ActivityGlassAppearance>>>;

export const ACTIVITY_GLASS_MAX_BLUR = 14;

/** The full Subagent Lab card uses size-16 in its stacked layout. */
export const ACTIVITY_GLASS_REFERENCE_WIDTH = 64;

export function activityBlurPercent(blur: number) {
  return (blur * 100) / ACTIVITY_GLASS_REFERENCE_WIDTH;
}

/** Convert artwork tuned at a different width to the same responsive scale. */
export function activityBlurAtWidth(blur: number, width: number) {
  return (blur * ACTIVITY_GLASS_REFERENCE_WIDTH) / width;
}

export const ACTIVITY_GLASS_TINTS = {
  neutral: "var(--background)",
  organic: "color-mix(in oklch, var(--background) 92%, var(--accent))",
  amber: "color-mix(in oklch, var(--background) 92%, #b77945)",
} as const;

export const ACTIVITY_GLASS_BY_STATE: Record<AgentDotState, ActivityGlassAppearance> = {
  idle: { opacity: 0.5, blur: 4.25, brightness: 1.15, tint: ACTIVITY_GLASS_TINTS.neutral },
  working: { opacity: 0.28, blur: 5, brightness: 1.75, tint: ACTIVITY_GLASS_TINTS.organic },
  waiting: { opacity: 0.67, blur: 4.25, brightness: 1.7, tint: ACTIVITY_GLASS_TINTS.neutral },
  blocked: { opacity: 0.1, blur: 5.5, brightness: 2, tint: ACTIVITY_GLASS_TINTS.amber },
  complete: { opacity: 0.25, blur: 5.5, brightness: 1.55, tint: ACTIVITY_GLASS_TINTS.neutral },
};

/** One state selects both layers; overrides only change the material for that state. */
export function activityGlassForState(
  state: AgentDotState,
  overrides?: ActivityGlassByState | number,
  intensity?: number
): ActivityGlassAppearance {
  const resolvedOverrides =
    typeof overrides === "object" && overrides !== null ? overrides : undefined;
  const resolvedIntensity = typeof overrides === "number" ? overrides : intensity;
  const defaults = ACTIVITY_GLASS_BY_STATE[state];
  const appearance = { ...defaults, ...resolvedOverrides?.[state] };

  const baseOpacity = Number.isFinite(appearance.opacity)
    ? Math.max(0, Math.min(1, appearance.opacity))
    : defaults.opacity;
  const baseBlur = Number.isFinite(appearance.blur)
    ? Math.max(0, Math.min(ACTIVITY_GLASS_MAX_BLUR, appearance.blur))
    : defaults.blur;
  const baseBrightness = Number.isFinite(appearance.brightness)
    ? Math.max(0, Math.min(2, appearance.brightness))
    : defaults.brightness;
  const tint = appearance.tint?.trim() || defaults.tint;

  if (resolvedIntensity === undefined || !Number.isFinite(resolvedIntensity)) {
    return {
      opacity: baseOpacity,
      blur: baseBlur,
      brightness: baseBrightness,
      tint,
    };
  }

  const clamped = Math.max(0, Math.min(1, resolvedIntensity));

  return {
    opacity: Math.max(0, Math.min(1, Number((baseOpacity - clamped * 0.08).toFixed(4)))),
    blur: Math.max(
      0,
      Math.min(ACTIVITY_GLASS_MAX_BLUR, Number((baseBlur + clamped * 0.35).toFixed(4)))
    ),
    brightness: Math.max(0, Math.min(2, Number((baseBrightness + clamped * 0.14).toFixed(4)))),
    tint,
    saturation: Number((1.12 + clamped * 0.24).toFixed(4)),
  };
}

export type ActivityMarkGlassProfile = ActivityGlassAppearance & {
  saturation: number;
  motionScale: number;
};

/**
 * Computes the glass material profile for `OrganicAgent`, optionally modulated by
 * normalized processing intensity in `[0, 1]`.
 */
export function getActivityMarkGlassProfile(
  stateOrOptions:
    | AgentDotState
    | {
        state?: AgentDotState;
        overrides?: ActivityGlassByState;
        intensity?: number;
      } = "idle",
  overridesOrIntensity?: ActivityGlassByState | number,
  maybeIntensity?: number
): ActivityMarkGlassProfile {
  const state: AgentDotState =
    typeof stateOrOptions === "object" && stateOrOptions !== null
      ? (stateOrOptions.state ?? "idle")
      : stateOrOptions;
  const overrides: ActivityGlassByState | undefined =
    typeof stateOrOptions === "object" && stateOrOptions !== null
      ? stateOrOptions.overrides
      : typeof overridesOrIntensity === "object" && overridesOrIntensity !== null
        ? overridesOrIntensity
        : undefined;
  const rawIntensity: number | undefined =
    typeof stateOrOptions === "object" && stateOrOptions !== null
      ? stateOrOptions.intensity
      : typeof overridesOrIntensity === "number"
        ? overridesOrIntensity
        : maybeIntensity;

  const base = activityGlassForState(state, overrides, rawIntensity);
  const hasIntensity = rawIntensity !== undefined && Number.isFinite(rawIntensity);
  const clamped = hasIntensity ? Math.max(0, Math.min(1, rawIntensity)) : 0;

  return {
    ...base,
    saturation: base.saturation ?? 1.12,
    motionScale: hasIntensity ? Number((0.85 + clamped * 1.0).toFixed(4)) : 1,
  };
}
