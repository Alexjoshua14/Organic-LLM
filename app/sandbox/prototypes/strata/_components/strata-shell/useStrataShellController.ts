"use client";

import type { PersistRecording } from "@/lib/strata/narration";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

import {
  type ActionStatusState,
  type SourceDocLayout,
  type StrataMainTab,
} from "./strata-shell-model";
import { useStrataDocument } from "./useStrataDocument";
import { useStrataEmbed } from "./strata-embed";

import {
  StrataGenerateResponseSchema,
  type StrataPageWithSections,
  type StrataSourceComposerSettings,
} from "@/lib/schemas/strata";
import {
  applyGeneration,
  draftNeedsRefresh,
  generationSnapshot,
  generationState,
  getGenerationContext,
} from "@/lib/strata/editor-document";
import {
  mergeStrataElaboratedTtsSlotIntoContentJson,
  INLINE_SECTION_BYTES,
} from "@/lib/strata/elaborated-tts";
import { parseSourceComposerSettings } from "@/lib/strata/text-sources";

type ActionStatus = { state: ActionStatusState; text: string };
const IDLE: ActionStatus = { state: "idle", text: "" };
const FEEDBACK_MS = 4_000;

export function useStrataShellController(
  initialData: StrataPageWithSections,
  initialLocalOnly: boolean
) {
  const embed = useStrataEmbed();
  const {
    documentData,
    queue,
    edit,
    setSections,
    localOnly,
    applyLocalOnlyMode,
    status,
    flush,
    download,
  } = useStrataDocument(initialData, initialLocalOnly);
  const { page, sections } = documentData;
  const [actionStatus, setActionStatus] = useState<ActionStatus>(IDLE);
  const [activeTab, setActiveTab] = useState<StrataMainTab>(() => {
    if (!embed) return initialData.sections.elaborated.content.trim() ? "synthesis" : "source";

    return embed.view === "settings" || embed.view === "synthesis" ? embed.view : "source";
  });
  const [sourceDocLayout, setSourceDocLayout] = useState<SourceDocLayout>(
    embed?.view === "compare" ? "split" : embed?.view === "refined" ? "refined" : "raw"
  );
  // Honor an explicit request to edit a particular section without remounting
  // a live editor or discarding the current save queue.
  const displayRequestId = embed?.kind === "stage" ? embed.displayRequestId : undefined;
  const previousRequest = useRef(displayRequestId);
  const requestedView = embed?.view;

  useEffect(() => {
    if (!displayRequestId || displayRequestId === previousRequest.current) return;
    previousRequest.current = displayRequestId;
    setActiveTab(
      requestedView === "settings" || requestedView === "synthesis" ? requestedView : "source"
    );
    setSourceDocLayout(
      requestedView === "compare" ? "split" : requestedView === "refined" ? "refined" : "raw"
    );
  }, [displayRequestId, requestedView]);

  const [isGenerating, setIsGenerating] = useState(false);
  const running = useRef<AbortController | null>(null);
  const reducedMotion = useReducedMotion();
  const state = useMemo<ReturnType<typeof generationState>>(
    () => generationState(sections, initialData.sections),
    [sections, initialData.sections]
  );

  useEffect(
    () => () => {
      running.current?.abort();
    },
    []
  );
  useEffect(() => {
    if (actionStatus.state !== "completed") return;
    const timer = setTimeout(() => setActionStatus(IDLE), FEEDBACK_MS);

    return () => clearTimeout(timer);
  }, [actionStatus]);

  const applySourceComposerSettingsPatch = useCallback(
    (patch: Partial<StrataSourceComposerSettings>) => {
      setSections((prev) => {
        const raw = prev.raw_text;
        const settings = { ...parseSourceComposerSettings(raw.contentJson), ...patch };

        return {
          ...prev,
          raw_text: {
            ...raw,
            contentJson: { ...raw.contentJson, sourceComposerSettings: settings },
          },
        };
      });
    },
    [setSections]
  );

  const persistElaboratedContentJson: PersistRecording = async (slot, payload) => {
    const current = queue.current.sections;

    if (current.elaborated.content !== sections.elaborated.content) return false;
    const contentJson = mergeStrataElaboratedTtsSlotIntoContentJson(
      current.elaborated.contentJson,
      slot,
      payload
    );
    const elaborated = { ...current.elaborated, contentJson };

    if (new Blob([JSON.stringify(elaborated)]).size > INLINE_SECTION_BYTES) return false;
    setSections({ ...current, elaborated });

    return flush();
  };

  const rename = (title: string) => {
    const current = queue.current;

    if (!title.trim() || current.page.title === title.trim()) return;
    edit({ ...current, page: { ...current.page, title: title.trim() } });
    void flush();
  };

  const runGenerate = async (overwriteElaborated = false) => {
    if (embed?.kind === "sample") return;
    const submitted = queue.current.sections;
    const currentState = generationState(submitted, initialData.sections);

    if (running.current || currentState === "empty" || currentState === "long") return;

    const controller = new AbortController();

    running.current = controller;
    setIsGenerating(true);
    const hasSynthesis = Boolean(submitted.elaborated.content.trim());
    const refineOnly = hasSynthesis && !overwriteElaborated;

    setActionStatus({
      state: "loading",
      text: refineOnly ? "Refining draft…" : "Composing synthesis…",
    });
    try {
      const res = await fetch("/api/prototypes/strata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          mode: submitted.refined_text.content.trim() || hasSynthesis ? "update" : "create",
          overwriteElaborated,
          sectionsSnapshot: generationSnapshot(submitted),
          rawGenerationMetadata: { generationContext: getGenerationContext(submitted.raw_text) },
        }),
      });
      const payload = await res.json().catch(() => null);

      if (controller.signal.aborted) return;
      if (!res.ok) {
        setActionStatus({
          state: "error",
          text:
            typeof payload?.error === "string"
              ? payload.error
              : "Couldn’t finish the draft. Try again.",
        });

        return;
      }
      const parsed = StrataGenerateResponseSchema.safeParse(payload);

      if (!parsed.success) {
        setActionStatus({
          state: "error",
          text: "The draft was incomplete. Your sources are intact. Try again.",
        });

        return;
      }

      const changed = submitted.raw_text.content !== queue.current.sections.raw_text.content;

      edit(applyGeneration(queue.current, parsed.data, overwriteElaborated));
      setActionStatus({
        state: "completed",
        text: changed
          ? "Draft ready. Sources changed during generation."
          : refineOnly
            ? "Draft updated. Synthesis kept."
            : "Synthesis ready.",
      });
      await flush();
    } catch {
      if (!controller.signal.aborted) {
        setActionStatus({
          state: "error",
          text: "Couldn’t reach Strata. Check your connection and try again.",
        });
      }
    } finally {
      if (controller.signal.aborted) setActionStatus(IDLE);
      running.current = null;
      setIsGenerating(false);
    }
  };

  return {
    page,
    sections,
    setSections,
    activeTab,
    setActiveTab,
    sourceDocLayout,
    setSourceDocLayout,
    localOnly,
    applyLocalOnlyMode,
    status,
    queue,
    download,
    flush,
    rename,
    reducedMotion,
    actionStatus,
    dismissStatus: () => setActionStatus(IDLE),
    isGenerating,
    state,
    draftStale: draftNeedsRefresh(sections, initialData.sections),
    runGenerate,
    stop: () => running.current?.abort(),
    applySourceComposerSettingsPatch,
    persistElaboratedContentJson,
  } as const;
}
