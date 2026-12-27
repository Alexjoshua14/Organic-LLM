"use client";

import type { ChatExperience } from "@/lib/chat/chat-experience";
import type { ContextEffortLevel } from "@/lib/memory/context-effort";
import type { ChatEffortLevel } from "@/lib/schemas/chat-effort";
import type { InputMarkdownMode } from "@/components/chat/core-input/core-input-context";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import {
  CORE_INPUT_LAYOUT,
  isInCoreInputHysteresisBand,
  resolveCoreInputLayoutMode,
} from "@/components/chat/core-input/layout-breakpoints";
import { DEFAULT_CONTEXT_EFFORT } from "@/lib/memory/context-effort";
import { DEFAULT_CHAT_EFFORT } from "@/lib/schemas/chat-effort";
import { AUTO_CHAT_MODEL_ID } from "@/lib/schemas/chat-model-ids";

export type LabView = "product" | "focus" | "editor";
export type LabBackdrop = "chat" | "chrome";
export type LabSendOutcome = "complete" | "error";
/** The live voice bar above the composer: off, or one of the states the real bar shows. */
export type LabVoiceBarMode = "off" | "connecting" | "live" | "paused";
/** `none` leaves `experience` undefined, which is what non-Arcadia surfaces pass today. */
export type LabExperience = ChatExperience | "none";

/** Knobs for the shipped `CoreInput` rendered as-is. Mirrors its public props plus stage chrome. */
export type ProductLabState = {
  stageWidthPx: number;
  showStageBounds: boolean;
  showThread: boolean;
  backdrop: LabBackdrop;
  sendOutcome: LabSendOutcome;
  voiceBar: LabVoiceBarMode;
  /** Saved setups predate the presentation switch and use CoreInput's Classic default. */
  presentation?: "classic" | "next";
  variant: "default" | "compact" | "stage-beta";
  submitVariant: "default" | "organic-glass";
  experience: LabExperience;
  enableMarkdownInputPreview: boolean;
  /** Provide `useSpeechFriendlyRef`, which is what makes the speech chip render. */
  speechChip: boolean;
  hideWebMemorySpeechToggles: boolean;
  steerButton: boolean;
  steerPending: boolean;
  showContextBudget: boolean;
  sentMessageShimmer: boolean;
  disabled: boolean;
  featureHints: boolean;
};

/** Lab-owned `CoreInputControlsValue` fields plus fixture inputs for isolated controls. */
export type FocusLabState = {
  showLabels: boolean;
  useCondensedLayout: boolean;
  useWebSearch: boolean;
  useMemories: boolean;
  useSpeechFriendly: boolean;
  inputMarkdownMode: InputMarkdownMode;
  modelId: string;
  effort: ChatEffortLevel;
  showContextEffort: boolean;
  contextEffort: ContextEffortLevel;
  /** Drives "has draft" affordances (submit ready vs idle, steer enabled). */
  draftText: string;
  /** 0–1 share of the model's input budget the fixture context budget reports as used. */
  budgetFill: number;
  budgetModelId: string;
};

export type CoreInputLabState = {
  product: ProductLabState;
  focus: FocusLabState;
};

export const LAB_STORAGE_KEY = "organic-llm-lab-core-input-v1";

/**
 * `CoreInput` persists model / effort / memory under caller-provided keys; the lab supplies
 * its own so experiments never rewrite the real chat's preferences. Web search and
 * speech-friendly have no override and stay on the shared keys.
 */
export const LAB_COMPOSER_PREF_KEYS = {
  model: "organic-llm-lab-core-input-model",
  effort: "organic-llm-lab-core-input-effort",
  memories: "organic-llm-lab-core-input-memories",
} as const;

export const STAGE_WIDTH_RANGE = { min: 320, max: 1024, step: 4 } as const;
const SHELL_WIDTH = { phone: 375, tablet: 768, desktop: 960 } as const;

/** Presets straddle the composer's own breakpoints so each layout mode is one click away. */
export const STAGE_WIDTH_PRESETS = [
  { label: "Phone", widthPx: SHELL_WIDTH.phone },
  { label: "Condensed", widthPx: CORE_INPUT_LAYOUT.condensedAtPx - 24 },
  {
    label: "Band",
    widthPx: Math.round((CORE_INPUT_LAYOUT.hideLabelsAtPx + CORE_INPUT_LAYOUT.showLabelsAtPx) / 2),
  },
  { label: "Labels", widthPx: CORE_INPUT_LAYOUT.showLabelsAtPx + 24 },
  { label: "Chat", widthPx: SHELL_WIDTH.tablet },
  { label: "Wide", widthPx: SHELL_WIDTH.desktop },
] as const;

/** Original Classic setup, also the starting point for the Arcadia stories below. */
export const DEFAULT_PRODUCT_STATE: ProductLabState = {
  stageWidthPx: SHELL_WIDTH.tablet,
  showStageBounds: true,
  showThread: true,
  backdrop: "chat",
  sendOutcome: "complete",
  voiceBar: "off",
  variant: "default",
  submitVariant: "default",
  experience: "arcadia",
  enableMarkdownInputPreview: false,
  speechChip: true,
  hideWebMemorySpeechToggles: false,
  steerButton: false,
  steerPending: false,
  showContextBudget: true,
  sentMessageShimmer: false,
  disabled: false,
  featureHints: false,
};

/** Stories describe reproducible inputs only. Drafts and live control edits stay off the URL. */
export const PRODUCT_STORIES = [
  {
    id: "next-phone",
    label: "Next · Phone",
    props: { presentation: "next", stageWidthPx: SHELL_WIDTH.phone },
  },
  {
    id: "next-tablet",
    label: "Next · Tablet",
    props: { presentation: "next", stageWidthPx: SHELL_WIDTH.tablet },
  },
  {
    id: "next-desktop",
    label: "Next · Desktop",
    props: { presentation: "next", stageWidthPx: SHELL_WIDTH.desktop },
  },
  {
    id: "classic-compact",
    label: "Classic · Compact",
    props: { presentation: "classic", stageWidthPx: SHELL_WIDTH.phone, variant: "compact" },
  },
  {
    id: "classic-desktop",
    label: "Classic · Desktop",
    props: { presentation: "classic", stageWidthPx: SHELL_WIDTH.desktop },
  },
] as const;

export type ProductStory = (typeof PRODUCT_STORIES)[number];

export function parseProductStory(id: string | null): ProductStory | null {
  return PRODUCT_STORIES.find((story) => story.id === id) ?? null;
}

export function productLayout(state: ProductLabState, shellWidthPx: number) {
  const compact = state.presentation === "next" || state.variant === "compact";

  return {
    mode: resolveCoreInputLayoutMode(shellWidthPx, compact ? "compact" : "default"),
    inBand: !compact && isInCoreInputHysteresisBand(shellWidthPx),
  };
}

export const DEFAULT_FOCUS_STATE: FocusLabState = {
  showLabels: true,
  useCondensedLayout: false,
  useWebSearch: true,
  useMemories: true,
  useSpeechFriendly: false,
  inputMarkdownMode: "edit",
  modelId: AUTO_CHAT_MODEL_ID,
  effort: DEFAULT_CHAT_EFFORT,
  showContextEffort: true,
  contextEffort: DEFAULT_CONTEXT_EFFORT,
  draftText: "",
  budgetFill: 0.42,
  // A 200k window so realistic token counts move the ring; Auto's 1M barely registers.
  budgetModelId: "anthropic/claude-haiku-4.5",
};

const DEFAULT_STATE: CoreInputLabState = {
  product: DEFAULT_PRODUCT_STATE,
  focus: DEFAULT_FOCUS_STATE,
};

function initialState(story: ProductStory | null): CoreInputLabState {
  if (!story) return DEFAULT_STATE;

  return { ...DEFAULT_STATE, product: { ...DEFAULT_PRODUCT_STATE, ...story.props } };
}

export type LabPatch<T> = Partial<T> | ((prev: T) => Partial<T>);

function applyPatch<T>(prev: T, patch: LabPatch<T>): T {
  return { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) };
}

function readStoredState(): CoreInputLabState {
  try {
    const raw = localStorage.getItem(LAB_STORAGE_KEY);

    if (!raw) return DEFAULT_STATE;

    const parsed = JSON.parse(raw) as Partial<CoreInputLabState>;

    // Merge over defaults so knobs added later start from their default, not undefined.
    return {
      product: { ...DEFAULT_PRODUCT_STATE, ...(parsed.product ?? {}) },
      focus: { ...DEFAULT_FOCUS_STATE, ...(parsed.focus ?? {}) },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

/**
 * Lab knobs, persisted to localStorage so a full reload during `bun run dev` lands back on
 * the same configuration. A named story starts from its fixture and never reads or writes the
 * saved setup. Hold the previous composer out of the tree while switching between the two.
 */
export function useCoreInputLabState(story: ProductStory | null = null) {
  const [state, setState] = useState<CoreInputLabState>(DEFAULT_STATE);
  const [loadedStory, setLoadedStory] = useState<ProductStory | null>();
  const hydrated = loadedStory === story;

  useLayoutEffect(() => {
    setState(story ? initialState(story) : readStoredState());
    setLoadedStory(story);
  }, [story]);

  useEffect(() => {
    if (!hydrated || story) return;

    try {
      localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage full or unavailable — the lab still works for this session */
    }
  }, [hydrated, state, story]);

  const patchProduct = useCallback((patch: LabPatch<ProductLabState>) => {
    setState((prev) => ({ ...prev, product: applyPatch(prev.product, patch) }));
  }, []);

  const patchFocus = useCallback((patch: LabPatch<FocusLabState>) => {
    setState((prev) => ({ ...prev, focus: applyPatch(prev.focus, patch) }));
  }, []);

  const reset = useCallback(() => setState(initialState(story)), [story]);

  return { state, hydrated, patchProduct, patchFocus, reset };
}
