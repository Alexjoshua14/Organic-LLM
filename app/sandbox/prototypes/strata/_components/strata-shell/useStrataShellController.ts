"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

import {
  type ActionStatusState,
  type SourceDocLayout,
  type StrataMainTab,
} from "./strata-shell-model";
import { useStrataDocument } from "./useStrataDocument";

import {
  StrataGenerateResponseSchema,
  type StrataPageWithSections,
  type StrataSourceComposerSettings,
} from "@/lib/schemas/strata";
import {
  applyGeneration,
  generationSnapshot,
  generationState,
  getGenerationContext,
} from "@/lib/strata/editor-document";
import { parseSourceComposerSettings } from "@/lib/strata/text-sources";

type ActionStatus = { state: ActionStatusState; text: string };
const IDLE: ActionStatus = { state: "idle", text: "" };
const FEEDBACK_MS = 4_000;

export function useStrataShellController(
  initialData: StrataPageWithSections,
  initialLocalOnly: boolean
) {
  const { documentData, queue, edit, setSections, localOnly, applyLocalOnlyMode, status, flush } =
    useStrataDocument(initialData, initialLocalOnly);
  const { page, sections } = documentData;
  const [actionStatus, setActionStatus] = useState<ActionStatus>(IDLE);
  const [activeTab, setActiveTab] = useState<StrataMainTab>(() =>
    initialData.sections.elaborated.content.trim() ? "synthesis" : "source"
  );
  const [sourceDocLayout, setSourceDocLayout] = useState<SourceDocLayout>("raw");
  const [isGenerating, setIsGenerating] = useState(false);
  const running = useRef<AbortController | null>(null);
  const reducedMotion = useReducedMotion();
  const state = useMemo<ReturnType<typeof generationState>>(
    () => generationState(sections),
    [sections]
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

  const persistElaboratedContentJson = async (next: Record<string, unknown> | null) => {
    if (queue.current.sections.elaborated.content !== sections.elaborated.content) return;
    setSections((prev) => ({
      ...prev,
      elaborated: {
        ...prev.elaborated,
        contentJson: {
          ...prev.elaborated.contentJson,
          ...Object.fromEntries(
            Object.entries(next ?? {}).filter(
              ([key, value]) => value !== sections.elaborated.contentJson?.[key]
            )
          ),
        },
      },
    }));
    await flush();
  };

  const rename = (title: string) => {
    const current = queue.current;

    if (!title.trim() || current.page.title === title.trim()) return;
    edit({ ...current, page: { ...current.page, title: title.trim() } });
    void flush();
  };

  const runGenerate = async (overwriteElaborated = false) => {
    if (running.current || state === "empty" || state === "long") return;

    const controller = new AbortController();

    running.current = controller;
    setIsGenerating(true);
    const submitted = queue.current.sections;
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
      if (!changed) {
        setActiveTab(refineOnly ? "source" : "synthesis");
        setSourceDocLayout(refineOnly ? "refined" : "raw");
      }
      setActionStatus({
        state: "completed",
        text: changed
          ? "Draft ready. Your latest edits are still in Sources."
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
    flush,
    rename,
    reducedMotion,
    actionStatus,
    dismissStatus: () => setActionStatus(IDLE),
    isGenerating,
    state,
    runGenerate,
    stop: () => running.current?.abort(),
    applySourceComposerSettingsPatch,
    persistElaboratedContentJson,
  } as const;
}
