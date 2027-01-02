"use client";

import type { Editor } from "@tiptap/core";
import type { UIMessage } from "ai";
import type { ChatExperience } from "@/lib/chat/chat-experience";
import type { ChatStyle } from "@/lib/chat/chat-style";
import type { ContextBudgetEstimate } from "@/lib/chat/context-budget";
import type { ContextEffortLevel } from "@/lib/memory/context-effort";
import type { CoreInputInitialSettings } from "@/lib/core-input/settings-cookie";
import type { CoreInputScope } from "@/lib/core-input/scopes";
import type { CoreInputSettings, CoreInputSettingField } from "@/lib/core-input/settings";
import type { SubmitBinding } from "@/lib/core-input/submit-binding";
import type { SteerAction } from "./footer/steer-action";

import {
  type ReactNode,
  ChangeEventHandler,
  CSSProperties,
  SetStateAction,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
} from "react";
import { flushSync } from "react-dom";
import { useChat } from "@ai-sdk/react";
import { useReducedMotion } from "framer-motion";

import "@/styles/CoreInputMorph.css";

import {
  PromptInput,
  PromptInputHeader,
  PromptInputAttachments,
  PromptInputAttachment,
  PromptInputBody,
  PromptInputMessage,
} from "../../third-party/ai-elements/prompt-input";
import ShinyText from "../../ShinyText";
import { ChatMessageMarkdown } from "../chat-message-markdown";
import { ContextBudgetIndicator } from "../context-budget-indicator";
import { HomeComposerLumenShell } from "../home-composer-lumen-shell";

import {
  CoreInputControlsProvider,
  CoreInputControlsValue,
  InputMarkdownMode,
} from "./core-input-context";
import { CoreInputFooter } from "./footer/core-input-footer";
import { resolveFooterPlacement } from "./footer/footer-placement";
import { CoreInputOptions } from "./core-input-options";
import { CoreInputSteerTab, CoreInputStrip } from "./steer-tab";
import { ComposerAddFilesButton } from "./controls/add-files-button";
import { ComposerEditor, focusDraftFromShell } from "./editor/composer-editor";
import { LumenSubmit } from "./editor/lumen-submit";
import { isComposerKeySubmit } from "./editor/submit-keys";
import { useContainedScroll } from "./editor/contained-scroll";
import { useComposerReflow } from "./editor/use-composer-reflow";
import {
  COMPACT_ROW_BAND,
  COMPACT_ROW_LINE,
  COMPACT_SUBMIT_CLASS,
  composerDraftClassName,
} from "./compact-row";
import { ComposerMicButton } from "./controls/mic-button";
import "./compact.css";
import { organicGlassSubmitClassName, PromptInputSubmit } from "./submit/submit-button";
import { SubmitGlyph } from "./submit/submit-glyph";
import { SubmitKeyHint, useSubmitKeyButtonProps } from "./submit/submit-key-hint";
import { useCoreInputLayout } from "./use-core-input-layout";

import { PersonaSpark } from "@/components/personas/persona-spark";
import { usePersonaSessionOptional } from "@/components/personas/persona-session-provider";
import { DiagramNodeChip } from "@/components/mermaid/diagram-node-chip";
import { CoreInputVoiceDrawerSlot } from "@/components/voice/core-input-voice-drawer-slot";
import {
  ComposerLessonLayer,
  type ComposerLessonsConfig,
} from "@/components/onboarding/lessons/composer-lesson-layer";
import { createComposerSignals } from "@/lib/onboarding/composer-signals";
import { cn } from "@/lib/utils";
import {
  DEFAULT_COMPOSER_EFFORT,
  DEFAULT_COMPOSER_MEMORIES,
  DEFAULT_COMPOSER_MODEL,
  DEFAULT_COMPOSER_WEB_SEARCH,
} from "@/lib/chat/composer-tool-defaults";
import { ChatModel, ChatModels, getSelectableChatModels } from "@/lib/schemas/chat";
import { getSettings, setSettings } from "@/lib/user-settings";
import {
  CHAT_EFFORT_LEVELS,
  ChatEffortLevel,
  clampEffortForModel,
} from "@/lib/schemas/chat-effort";
import { DEFAULT_CONTEXT_EFFORT } from "@/lib/memory/context-effort";
import { readLegacyComposerPrefs, writeLegacyComposerPrefs } from "@/lib/core-input/legacy-prefs";
import { createMorphTimeline, type MorphTimeline } from "@/lib/core-input/morph-timeline";
import {
  CORE_INPUT_MORPH_FAST_FORWARD_RATE,
  CORE_INPUT_MORPH_PULSE_MS,
} from "@/lib/core-input/morph-timing";
import { changedSettingFields, settingsEqual } from "@/lib/core-input/settings";
import { writeSettingsCookie } from "@/lib/core-input/settings-cookie";
import { useHydrated } from "@/hooks/use-hydrated";
import { coreInputSnapshots } from "@/lib/core-input/snapshot-store";
import { coreInputSnapshotSync } from "@/lib/core-input/snapshot-sync";
import { parseSlashCommand, SLASH_COMMAND_DETAILS } from "@/lib/chat/slash-command";
import { useContextEffortSettings } from "@/hooks/use-context-effort-settings";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { deleteEmptyChat } from "@/data/supabase/chat";
import {
  isBlankChatMounted,
  releaseBlankChatMount,
  retainBlankChatMount,
} from "@/lib/chat/blank-chat-mount-registry";
import { useSharedChatContext } from "@/lib/context/chat-context";
import { useComposerDraft } from "@/hooks/use-composer-draft";
import { useAutoModelPreview } from "@/hooks/use-auto-model-preview";
import { formatCompactModelLabel, isAutoModelSelectorId } from "@/lib/llm/auto-model-router";
import { useDiagramNodeLinksOptional } from "@/lib/mermaid/diagram-node-links-context";
import { useMessageSendQueue } from "@/hooks/use-message-send-queue";
import { MessageSendQueueStrip } from "@/components/chat/message-send-queue-strip";
import { shouldEnqueueInsteadOfSend } from "@/lib/message-queue/dispatch-gates";
import { glass } from "@/components/design-system/primitives";
import { ThreadReferenceCard } from "@/components/chat/thread-reference/thread-reference-card";
import { parseThreadPointer, threadReferenceMarker } from "@/lib/chat/thread-reference";

type CoreInputProps = {
  /** Validated display seed for this scope, supplied by the request page. */
  initialSettings?: CoreInputInitialSettings | null;
  modelRef: React.RefObject<ChatModel>;
  effortRef?: React.RefObject<ChatEffortLevel>;
  useWebSearchRef: React.RefObject<boolean>;
  useMemoriesRef: React.RefObject<boolean>;
  useSpeechFriendlyRef?: React.RefObject<boolean>;
  sendMessage: ReturnType<typeof useChat>["sendMessage"];
  error?: Error | unknown;
  clearError?: ReturnType<typeof useChat>["clearError"];
  /** Called when input restores text after error; use to clear parent-held error (e.g. chatError). */
  onErrorCleared?: () => void;
  stop: ReturnType<typeof useChat>["stop"];
  status: ReturnType<typeof useChat>["status"];
  disabled?: boolean;
  className?: string;
  /** When set with isBlankChat, blank chat is auto-deleted on unmount if input is empty. */
  chatId?: string;
  isBlankChat?: boolean;
  /** Arcadia: toggle between textarea and rendered markdown preview in the same body slot. */
  enableMarkdownInputPreview?: boolean;
  /** One-time composer seed from URL (not sent until the user submits). */
  initialDraft?: string;
  /** Strata page assistant: web/memory/speech toggles live on the Source tab. */
  hideWebMemorySpeechToggles?: boolean;
  /** Prototype-only v2 submit treatment; default keeps the current production button unchanged. */
  submitVariant?: "default" | "organic-glass";
  /** Optional: notified on every composer text change (for ritual / ambient UIs). */
  onComposerTextChange?: (text: string) => void;
  /** When true, textarea swaps to shimmer text while status is submitted/streaming. Default false. */
  sentMessageShimmer?: boolean;
  /** Override persisted model id key (e.g. Delphi vs main chat). Other prefs use global keys. */
  modelLocalStorageKey?: string;
  /** Initial model when no stored preference exists (defaults to Auto for routing). */
  defaultModel?: ChatModel;
  /** Override persisted effort key (e.g. Delphi vs main chat). */
  effortLocalStorageKey?: string;
  /** Initial effort when no stored preference exists. */
  defaultEffort?: ChatEffortLevel;
  /** Override persisted memory toggle key (e.g. introspection vs main chat). */
  memoryLocalStorageKey?: string;
  /** Initial memory toggle when no stored preference exists. */
  defaultMemories?: boolean;
  /** Initial web search toggle when no stored preference exists. */
  defaultWebSearch?: boolean;
  /** When `id` changes, replaces composer text (e.g. assist reply injection). */
  /** `onlyIfEmpty`: restore text (e.g. a rejected side input) without overwriting a new draft. */
  composerInject?: { id: number; text: string; onlyIfEmpty?: boolean } | null;
  /** Cmd/Ctrl+Enter runs this instead of sending chat; primary submit unchanged. */
  onSecondarySubmit?: (text: string) => void | Promise<void>;
  secondarySubmitLabel?: string;
  secondarySubmitDisabled?: boolean;
  secondarySubmitPending?: boolean;
  /**
   * `compact` is a single-row layout with settings behind one options button; a narrow
   * composer of any variant uses the same layout automatically. `stage-beta` changes behavior
   * only (Stage's submit, its own saved preferences, no files). Its layout, controls and glass
   * are the default composer's, so Stage and Arcadia show the same thing.
   */
  variant?: "default" | "compact" | "stage-beta";
  /**
   * `next` is CoreInput Next (promoted from the CoreInput lab, COA-934): the compact row at every
   * width, settings that leave the focused draft in place, and a Lumen
   * rim that answers focus and hover. Behaviour is the same composer. Arcadia uses it by default
   * (Settings → Labs → Classic Arcadia composer switches it back); other surfaces stay `classic`.
   */
  presentation?: "classic" | "next";
  /** A synthetic lab story has no thread, thread references, saved preferences or draft routing. */
  labPreview?: boolean;
  /** Optional realtime start/stop control. It takes the dictation mic's place. */
  voiceControl?: ReactNode;
  /**
   * Opt in to the composer's feature tip (what informs each reply, on Search and Memory). Pass it
   * only once the tip is relevant, e.g. after the first reply; CoreInput also holds it while a
   * reply is in flight or a draft is being written.
   */
  featureHints?: boolean;
  /** When false, hides the context budget donut. */
  showContextBudget?: boolean;
  /** Server stream snapshot from the latest assembled turn. */
  streamContextBudget?: ContextBudgetEstimate | null;
  /** Bumps server polling after each completed stream. */
  contextBudgetRefreshKey?: number;
  /** When set, context budget composes locally from scaffold + these messages. */
  threadMessages?: UIMessage[];
  partialHistory?: boolean;
  experience?: ChatExperience;
  chatStyle?: ChatStyle;
  /**
   * Multi-mode: submit enqueues to the server queue instead of calling `sendMessage`.
   * Composer stays free while the agent streams or budget is exhausted.
   * Requires `chatId`. Arcadia multitask shell should pass this when multi mode is on.
   */
  queueSendMode?: boolean;
  /** Optional multitask subagent id stored with the queue row. */
  queueTargetAgentId?: string;
  /**
   * Surfaces that forward the unified persona (main chat, Arcadia) show its chip, and its Spark
   * replaces the send button while it is on.
   */
  personaEnabled?: boolean;
  /**
   * Remembers settings per thread or area, and morphs between them when the scope changes.
   * Omit to keep the legacy global prefs (sandbox labs and prototypes).
   */
  snapshotScope?: CoreInputScope;
  /** Mirrors the selected context effort for the caller's request builder. */
  contextEffortRef?: React.RefObject<ContextEffortLevel>;
  /**
   * `/name argument` commands run instead of sending. They pass the busy-stream gate, so a
   * command still works while the thread is answering. A command that can't run here returns
   * `false` (after telling the person why), so it doesn't count as a use of it.
   */
  slashCommands?: Partial<Record<string, (argument: string) => void | false>>;
  /**
   * Set while a side thread (e.g. `/btw`) owns the composer: drafts are not saved to
   * `chatId` and the context budget hides. Changing it clears the composer text.
   */
  sideThreadKey?: string | null;
  placeholder?: string;
  /**
   * The user's send key (Arcadia: `useSubmitBinding`). The button names it and only a pending
   * two-key shortcut prompts for the next key. Omit to keep Enter.
   */
  submitBinding?: SubmitBinding;
  /**
   * Composer lessons (Chat and Arcadia): short in-place lessons on this composer's edge. They
   * replace the `featureHints` tip. Omit everywhere else.
   */
  lessons?: ComposerLessonsConfig;
  /**
   * Thread tuning (experimental, Arcadia): shows the edit control beside Auto, and while an
   * intent is pinned the Auto pill and context budget show the pinned model.
   */
  threadTuning?: {
    enabled: boolean;
    panelOpen: boolean;
    pinned: { label: string; modelId: string; modelName: string } | null;
    onEdit: () => void;
  };
};

/** Settings currently on screen in any CoreInput: the starting frame for the next morph. */
let lastDisplayedSettings: CoreInputSettings | null = null;

/** Morph pulses target controls through these `data-core-input-morph-*` names. */
const MORPH_PULSE_ATTRIBUTE: Record<CoreInputSettingField, string> = {
  modelId: "data-core-input-morph-model",
  effort: "data-core-input-morph-effort",
  contextEffort: "data-core-input-morph-context-effort",
  webSearch: "data-core-input-morph-search",
  memories: "data-core-input-morph-memory",
  speechFriendly: "data-core-input-morph-speech",
};

function resolveAction(action: SetStateAction<boolean>, previous: boolean): boolean {
  return typeof action === "function" ? action(previous) : action;
}

/** Max length for the in-flight shimmer copy (matches AiInputForm). */
const SENT_MESSAGE_DISPLAY_MAX = 2000;

function truncateSentMessageDisplay(raw: string): string {
  const t = raw.trim() === "" ? " " : raw.trim();

  return t.length > SENT_MESSAGE_DISPLAY_MAX ? `${t.slice(0, SENT_MESSAGE_DISPLAY_MAX)}\u2026` : t;
}

/**
 * The shared chat composer. Its parts, roughly top to bottom (draft hydration sits between
 * the settings declarations and their write paths):
 *
 * 1. **Settings state**: model, effort, context effort, and the search / memory / speech
 *    toggles. `commitUserChange` is the only path that persists; `applySettings` mirrors
 *    state into the caller's refs, which the request builder reads at send time.
 * 2. **Scope morph**: `morphTo` and the hydration effects that resolve per-scope snapshots
 *    (see `docs/design/core-input-morph.md`).
 * 3. **Draft**: blank-chat auto-delete, error restore, URL seed, assist inject, saved drafts.
 * 4. **Send**: busy-stream gate, slash commands, `handleSubmit`, and the steer action.
 * 5. **Render**: body (textarea, shimmer, or markdown preview), the controls context, then
 *    `CoreInputFooter` placed by `resolveFooterPlacement`.
 *
 * Footer controls never take props from here directly. They read `CoreInputControlsContext`
 * (`core-input-context.tsx`), so a control renders the same on the toolbar, in a menu, or in
 * the CoreInput lab.
 */
export const CoreInput: React.FC<CoreInputProps> = ({
  modelRef,
  effortRef,
  useWebSearchRef,
  useMemoriesRef,
  useSpeechFriendlyRef,
  sendMessage,
  error,
  clearError,
  onErrorCleared,
  stop,
  status,
  disabled,
  className,
  chatId: threadId,
  isBlankChat,
  enableMarkdownInputPreview = false,
  initialDraft,
  hideWebMemorySpeechToggles = false,
  submitVariant = "default",
  onComposerTextChange,
  sentMessageShimmer = false,
  modelLocalStorageKey,
  defaultModel = DEFAULT_COMPOSER_MODEL,
  effortLocalStorageKey,
  defaultEffort = DEFAULT_COMPOSER_EFFORT,
  memoryLocalStorageKey,
  defaultMemories = DEFAULT_COMPOSER_MEMORIES,
  defaultWebSearch = DEFAULT_COMPOSER_WEB_SEARCH,
  composerInject,
  onSecondarySubmit,
  secondarySubmitLabel = "Tune",
  secondarySubmitDisabled = false,
  secondarySubmitPending = false,
  variant = "default",
  presentation = "classic",
  labPreview = false,
  voiceControl,
  featureHints = false,
  showContextBudget = true,
  streamContextBudget,
  contextBudgetRefreshKey = 0,
  threadMessages,
  partialHistory,
  experience,
  chatStyle,
  queueSendMode = false,
  queueTargetAgentId,
  personaEnabled = false,
  snapshotScope: settingsScope,
  initialSettings,
  contextEffortRef,
  slashCommands,
  sideThreadKey = null,
  placeholder,
  submitBinding,
  lessons,
  threadTuning,
}) => {
  const chatId = labPreview ? undefined : threadId;
  const snapshotScope = labPreview ? undefined : settingsScope;
  const { refreshSidebarChats } = useSharedChatContext();
  // What this composer just did, for its lessons. Free when nothing listens.
  const [lessonSignals] = useState(createComposerSignals);
  /** Set in the synchronous submit capture: the send key (not a click) sent this. */
  const submitViaKeyRef = useRef(false);
  const persona = usePersonaSessionOptional();
  const personaActive = personaEnabled && Boolean(persona?.session);
  const diagramNodeLinks = useDiagramNodeLinksOptional();
  const queueEnabled = shouldEnqueueInsteadOfSend(queueSendMode) && Boolean(chatId);
  const messageQueue = useMessageSendQueue({
    threadId: chatId,
    enabled: queueEnabled,
  });

  const modelStorageKey = modelLocalStorageKey ?? "organic-llm-selected-model";
  const effortStorageKey = effortLocalStorageKey ?? "organic-llm-selected-effort";
  const memoriesStorageKey = memoryLocalStorageKey ?? "organic-llm-memories";
  const legacyPrefKeys = useMemo(
    () => ({ model: modelStorageKey, effort: effortStorageKey, memories: memoriesStorageKey }),
    [modelStorageKey, effortStorageKey, memoriesStorageKey]
  );

  const [text, setText] = useState<string>("");
  const [recentlySentText, setRecentlySentText] = useState<string>(""); // For failed/aborted sends
  const recentlySentTextRef = useRef<string>(""); // So restore effect sees value before state flushes
  const pendingSendRef = useRef<{ threadId: string | undefined } | null>(null);
  const [pendingSend, setPendingSend] = useState<typeof pendingSendRef.current>(null);
  const hydrated = useHydrated();
  const seed =
    !labPreview && initialSettings?.scopeKey === snapshotScope?.key && !snapshotScope?.ephemeral
      ? initialSettings
      : null;
  // Client navigation starts from the last displayed frame; hydration must use the server seed.
  const [initialFrame] = useState<CoreInputSettings>(
    () =>
      (hydrated && snapshotScope && variant !== "stage-beta" ? lastDisplayedSettings : null) ??
      seed?.settings ?? {
        modelId: defaultModel.id,
        effort: defaultEffort,
        contextEffort: DEFAULT_CONTEXT_EFFORT,
        webSearch: defaultWebSearch,
        memories: defaultMemories,
        speechFriendly: false,
      }
  );
  const [model, setModel] = useState<ChatModel>(
    () => ChatModels.find((entry) => entry.id === initialFrame.modelId) ?? defaultModel
  );
  const [effort, setEffort] = useState<ChatEffortLevel>(initialFrame.effort);
  const isAdmin = useIsAdmin();
  const selectableModels = useMemo(() => getSelectableChatModels(isAdmin === true), [isAdmin]);
  const [useWebSearch, setUseWebSearch] = useState<boolean>(initialFrame.webSearch);
  const [useMemories, setUseMemories] = useState<boolean>(initialFrame.memories);
  const [useSpeechFriendly, setUseSpeechFriendly] = useState<boolean>(initialFrame.speechFriendly);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [threadReferences, setThreadReferences] = useState<string[]>([]);
  const addThreadReference = (id: string) => {
    const pointer = parseThreadPointer(id);
    const cap = variant === "stage-beta" ? 3 : 8;

    // Already attached, or no room: nothing changes, so it isn't a use of the feature either.
    if (!pointer || threadReferences.includes(pointer) || threadReferences.length >= cap) return;
    setThreadReferences((current) => [...new Set([...current, pointer])].slice(0, cap));
    lessonSignals.emit({ type: "thread-reference" });
  };

  useEffect(() => {
    setThreadReferences([]);
  }, [chatId, sideThreadKey]);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const [composerEditor, setComposerEditor] = useState<Editor | null>(null);
  // A send sequence's first step was pressed; the hint names the second.
  const [submitPending, setSubmitPending] = useState(false);
  const submitKeyButtonProps = useSubmitKeyButtonProps(submitBinding);
  // The Next and compact composers always use the compact row, with no responsive footer.
  const next = presentation === "next";
  const fixedCompact = next || variant === "compact";
  const { showLabels, isCondensed } = useCoreInputLayout(fixedCompact ? null : toolsRef);
  const { enabled: experimentalContextEffort, level: savedContextEffort } =
    useContextEffortSettings(
      seed
        ? { enabled: seed.experimentalContextEffort, level: seed.settings.contextEffort }
        : undefined
    );
  const [contextEffort, setContextEffort] = useState<ContextEffortLevel>(
    initialFrame.contextEffort
  );
  // A story shows the fullest panel whatever this browser's beta setting says.
  const contextEffortEnabled = labPreview || experimentalContextEffort;
  const showContextEffort = experience === "arcadia" && useMemories && contextEffortEnabled;
  const [inputMarkdownMode, setInputMarkdownMode] = useState<InputMarkdownMode>("edit");
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const morphRootRef = useRef<HTMLDivElement | null>(null);
  const morphRef = useRef<MorphTimeline | null>(null);
  const [morphing, setMorphing] = useState(false);
  const settingsRef = useRef<CoreInputSettings>(initialFrame);
  const snapshotScopeRef = useRef(snapshotScope);

  snapshotScopeRef.current = snapshotScope;
  const scopeKey = snapshotScope?.key ?? null;
  const hasHydratedRef = useRef(false);
  const seededOnMount = useRef(Boolean(seed));
  const appliedInitialDraft = useRef(false);
  const appliedComposerInjectId = useRef<number | null>(null);

  // Refs for unmount cleanup: must see latest values when component unmounts
  const inputEmptyRef = useRef(false);
  const statusRef = useRef<typeof status>("ready");
  const isBlankChatRef = useRef(Boolean(isBlankChat));

  inputEmptyRef.current = text.trim() === "" && threadReferences.length === 0;
  statusRef.current = status ?? "ready";
  isBlankChatRef.current = Boolean(isBlankChat);
  // Mirror the toggle state into the caller-owned refs every render, so the value
  // sent (read from the ref at submit time) always matches what the composer shows.
  if (useWebSearchRef) useWebSearchRef.current = useWebSearch;
  if (useMemoriesRef) useMemoriesRef.current = useMemories;

  /**
   * Auto-delete blank chats only on true leave (unmount with no remount).
   *
   * Important: do **not** list `isBlankChat` in the effect deps. On the first send,
   * AI SDK `pushMessage` updates messages (isBlankChat → false) before `status`
   * becomes `"submitted"`. An effect cleanup that closed over `isBlankChat: true`
   * would call `deleteEmptyChat` while the optimistic message was not yet persisted,
   * deleting the thread mid-turn (Arcadia multitask looks like a crash + new chat).
   */
  useEffect(() => {
    if (!chatId) return;

    retainBlankChatMount(chatId);

    return () => {
      releaseBlankChatMount(chatId);

      const shouldDelete =
        isBlankChatRef.current && inputEmptyRef.current && statusRef.current === "ready";

      if (!shouldDelete) return;

      const id = chatId;

      queueMicrotask(() => {
        // Same-tick remount (multitask layout / Strict Mode) — keep the thread.
        if (isBlankChatMounted(id)) return;

        void deleteEmptyChat(id).then((res) => {
          if (res.ok) refreshSidebarChats();
        });
      });
    };
  }, [chatId, refreshSidebarChats]);

  useEffect(() => {
    if (!enableMarkdownInputPreview) {
      setInputMarkdownMode("edit");
    }
  }, [enableMarkdownInputPreview]);

  // Restore input text when the last send failed (e.g. rate limit). Use ref so we have the
  // sent text even when the error arrives before React has committed setRecentlySentText.
  useEffect(() => {
    const hasError = status === "error" || error;
    const toRestore = recentlySentText || recentlySentTextRef.current;

    if (hasError && toRestore && text.trim() === "") {
      setText(toRestore);
      onComposerTextChange?.(toRestore);
      setRecentlySentText("");
      recentlySentTextRef.current = "";
      // Sync into the actual textarea (PromptInput internal state) so the user sees it
      if (textareaRef.current) {
        textareaRef.current.value = toRestore;
        textareaRef.current.dispatchEvent(new Event("input", { bubbles: true }));
        textareaRef.current.focus();
      }
      clearError?.();
      onErrorCleared?.();
    }
  }, [
    status,
    error,
    recentlySentText,
    text.trim(),
    clearError,
    onErrorCleared,
    onComposerTextChange,
  ]);

  // Clear preserved sent text when the round-trip completes (mirrors AiInputForm).
  useEffect(() => {
    if (status !== "ready") return;
    setRecentlySentText("");
    recentlySentTextRef.current = "";
  }, [status]);

  // Seed composer from homepage routing (or similar) once; does not auto-send.
  useLayoutEffect(() => {
    if (appliedInitialDraft.current) return;
    const draft = initialDraft?.trim();

    if (!draft) return;
    appliedInitialDraft.current = true;
    setText(draft);
    const el = textareaRef.current;

    if (el) {
      el.value = draft;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.focus();
    }
  }, [initialDraft]);

  useEffect(() => {
    if (!composerInject) return;
    if (appliedComposerInjectId.current === composerInject.id) return;
    appliedComposerInjectId.current = composerInject.id;
    if (composerInject.onlyIfEmpty && (textareaRef.current?.value ?? "").trim()) return;
    setText(composerInject.text);
    onComposerTextChange?.(composerInject.text);
    const el = textareaRef.current;

    if (el) {
      el.value = composerInject.text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (composerInject.text.length > 0) {
        el.focus();
      }
    }
  }, [composerInject, onComposerTextChange]);

  const hasHigherPriorityHydration = useCallback(() => {
    if (composerInject && appliedComposerInjectId.current !== composerInject.id) {
      return true;
    }

    if (appliedComposerInjectId.current === composerInject?.id) {
      return true;
    }

    const draft = initialDraft?.trim();

    if (draft && !appliedInitialDraft.current) {
      return true;
    }

    if (appliedInitialDraft.current && draft) {
      return true;
    }

    return false;
  }, [composerInject, initialDraft]);

  const { clearDraftOnSend, draftRestored } = useComposerDraft({
    // A side thread's text belongs to that thread, not to `chatId`'s saved draft.
    chatId: sideThreadKey ? undefined : chatId,
    text,
    setText,
    textareaRef,
    onComposerTextChange,
    status: status ?? "ready",
    error,
    hasHigherPriorityHydration,
  });

  const appliedModelIdRef = useRef<string | null>(null);
  const userChangedInScopeRef = useRef(false);

  // State and the caller's refs move together. Refs update synchronously so a send right
  // after (e.g. finishing a morph on submit) reads the settled values, not the last render's.
  const applySettings = useCallback(
    (next: CoreInputSettings) => {
      const nextModel = ChatModels.find((m) => m.id === next.modelId) ?? defaultModel;
      const settled = { ...next, modelId: nextModel.id };

      settingsRef.current = settled;
      if (!labPreview && variant !== "stage-beta") lastDisplayedSettings = settled;
      setModel((current) => (current.id === nextModel.id ? current : nextModel));
      setEffort(settled.effort);
      setContextEffort(settled.contextEffort);
      setUseWebSearch(settled.webSearch);
      setUseMemories(settled.memories);
      setUseSpeechFriendly(settled.speechFriendly);
      // Only on a real model change: callers such as the Strata assistant override this ref.
      if (modelRef && appliedModelIdRef.current !== nextModel.id) modelRef.current = nextModel;
      appliedModelIdRef.current = nextModel.id;
      if (effortRef) effortRef.current = settled.effort;
      if (contextEffortRef) contextEffortRef.current = settled.contextEffort;
      if (useWebSearchRef) useWebSearchRef.current = settled.webSearch;
      if (useMemoriesRef) useMemoriesRef.current = settled.memories;
      if (useSpeechFriendlyRef) useSpeechFriendlyRef.current = settled.speechFriendly;
    },
    [
      contextEffortRef,
      defaultModel,
      effortRef,
      labPreview,
      modelRef,
      useMemoriesRef,
      useSpeechFriendlyRef,
      useWebSearchRef,
      variant,
    ]
  );

  const persistUserSettings = useCallback(
    (next: CoreInputSettings, previous: CoreInputSettings) => {
      if (labPreview) return;
      const scope = snapshotScopeRef.current;

      // A side thread's changes end with it: no cache, no sync, no legacy prefs.
      if (scope?.ephemeral) {
        coreInputSnapshots.writeEphemeral(scope.key, next);

        return;
      }

      if (scope) {
        coreInputSnapshots.commit(scope, next);
        coreInputSnapshotSync.schedulePush();
      }

      if (variant === "stage-beta") return;
      writeLegacyComposerPrefs(localStorage, legacyPrefKeys, next);
      if (next.contextEffort !== previous.contextEffort) {
        setSettings({ contextEffortLevel: next.contextEffort });
      }
    },
    [labPreview, legacyPrefKeys, variant]
  );

  /** The only path that persists: settings the user chose, never settings they were shown. */
  const commitUserChange = useCallback(
    (partial: Partial<CoreInputSettings>) => {
      // Land the user's change on the morph's final frame rather than under a pending step.
      morphRef.current?.finish();
      const previous = settingsRef.current;
      const next = { ...previous, ...partial };

      next.effort = clampEffortForModel(next.modelId, next.effort);
      if (settingsEqual(previous, next)) return;
      userChangedInScopeRef.current = true;
      applySettings(next);
      persistUserSettings(next, previous);
    },
    [applySettings, persistUserSettings]
  );

  const commitToggle = useCallback(
    (field: "webSearch" | "memories" | "speechFriendly", action: SetStateAction<boolean>) => {
      morphRef.current?.finish();
      const previous = settingsRef.current[field];
      const next = resolveAction(action, previous);

      commitUserChange({ [field]: next });
      if (field !== "speechFriendly" && next !== previous) {
        lessonSignals.emit({ type: "toggle", field, on: next });
      }
    },
    [commitUserChange, lessonSignals]
  );
  const setUseWebSearchFromUser = useCallback(
    (action: SetStateAction<boolean>) => commitToggle("webSearch", action),
    [commitToggle]
  );
  const setUseMemoriesFromUser = useCallback(
    (action: SetStateAction<boolean>) => commitToggle("memories", action),
    [commitToggle]
  );
  const setUseSpeechFriendlyFromUser = useCallback(
    (action: SetStateAction<boolean>) => commitToggle("speechFriendly", action),
    [commitToggle]
  );
  const handleContextEffortChange = useCallback(
    (level: ContextEffortLevel) => commitUserChange({ contextEffort: level }),
    [commitUserChange]
  );

  /**
   * Moves CoreInput from `from` to `target`, one changed field at a time across the morph.
   * No `from` (first paint of an unscoped composer), no changes, or reduced motion: instant.
   */
  const morphTo = useCallback(
    (target: CoreInputSettings, from: CoreInputSettings | null) => {
      morphRef.current?.cancel();
      morphRef.current = null;
      const root = morphRootRef.current;
      const fields = from ? changedSettingFields(from, target) : [];

      if (!from || fields.length === 0 || reduceMotion || !root) {
        setMorphing(false);
        applySettings(target);

        return;
      }

      if (!settingsEqual(settingsRef.current, from)) applySettings(from);
      setMorphing(true);
      morphRef.current = createMorphTimeline({
        steps: fields,
        onStep: (field) => {
          applySettings({ ...settingsRef.current, [field]: target[field] });
          const attribute = MORPH_PULSE_ATTRIBUTE[field];

          root.setAttribute(attribute, "");
          window.setTimeout(() => root.removeAttribute(attribute), CORE_INPUT_MORPH_PULSE_MS);
        },
        onProgress: (progress) => {
          root.style.setProperty("--core-input-morph-progress", String(progress));
        },
        onDone: () => {
          morphRef.current = null;
          setMorphing(false);
        },
      });
    },
    [applySettings, reduceMotion]
  );

  useEffect(() => () => morphRef.current?.cancel(), []);

  // Seeds paint immediately. Without a cookie, wait until all passive preference reads
  // settle. Client-only remounts keep the controls visible while the scope morph runs.
  const [settingsReady, setSettingsReady] = useState(Boolean(seed) || hydrated);

  useEffect(() => setSettingsReady(true), []);

  // Resolve settings on mount and on every scope change, morphing from what was on screen.
  useLayoutEffect(() => {
    const scope = snapshotScopeRef.current;

    if (labPreview) {
      hasHydratedRef.current = true;
      // Stories remount for each preset. Keep edits if a caller passes a new control ref.
      applySettings(settingsRef.current);

      return;
    }

    const defaults: CoreInputSettings = {
      modelId: defaultModel.id,
      effort: defaultEffort,
      contextEffort: getSettings().contextEffortLevel ?? DEFAULT_CONTEXT_EFFORT,
      webSearch: defaultWebSearch,
      memories: defaultMemories,
      speechFriendly: false,
    };
    const legacy =
      variant === "stage-beta"
        ? defaults
        : readLegacyComposerPrefs(localStorage, legacyPrefKeys, defaults);
    const target = scope ? coreInputSnapshots.resolve(scope, legacy) : legacy;
    // A remount (navigating between areas) has no frame of its own; start from the last shown.
    const from = hasHydratedRef.current
      ? settingsRef.current
      : seededOnMount.current
        ? initialFrame
        : scope && variant !== "stage-beta"
          ? lastDisplayedSettings
          : null;

    writeSettingsCookie({
      experimentalContextEffort: getSettings().experimentalContextEffort,
      experimentalArcadiaMarkdownPreview: getSettings().experimentalArcadiaMarkdownPreview,
    });
    hasHydratedRef.current = true;
    userChangedInScopeRef.current = false;
    if (scope) coreInputSnapshotSync.start();
    // Unscoped composers own the legacy prefs outright and re-save them on load, as before
    // snapshots. Scoped ones only write them on a user change, never by being viewed.
    else if (variant !== "stage-beta")
      writeLegacyComposerPrefs(localStorage, legacyPrefKeys, target);
    morphTo(target, from);
  }, [
    applySettings,
    labPreview,
    scopeKey,
    initialFrame,
    legacyPrefKeys,
    defaultEffort,
    defaultMemories,
    defaultModel,
    defaultWebSearch,
    morphTo,
    variant,
  ]);

  // A server pull can land after mount with this scope's settings from another device.
  // Follow it unless the user has already changed something here.
  useEffect(() => {
    if (!scopeKey) return;

    return coreInputSnapshots.subscribe(() => {
      const scope = snapshotScopeRef.current;

      if (!scope || userChangedInScopeRef.current) return;
      const target = coreInputSnapshots.resolve(scope, settingsRef.current);

      if (!settingsEqual(target, settingsRef.current)) morphTo(target, settingsRef.current);
    });
  }, [scopeKey, morphTo]);

  // Unscoped composers follow the global context-effort setting (e.g. changed in Settings).
  useEffect(() => {
    if (labPreview || scopeKey || !hasHydratedRef.current) return;
    if (savedContextEffort === settingsRef.current.contextEffort) return;
    applySettings({ ...settingsRef.current, contextEffort: savedContextEffort });
  }, [labPreview, savedContextEffort, scopeKey, applySettings]);

  // Snap effort when the selected model doesn't support the current level. A correction,
  // not a choice, so it is applied without persisting.
  useEffect(() => {
    const next = clampEffortForModel(model.id, effort);

    if (next !== effort) {
      applySettings({ ...settingsRef.current, effort: next });
    }
  }, [model.id, effort, applySettings]);

  // Entering or leaving a side thread hands the composer over with an empty field.
  const sideThreadKeyRef = useRef(sideThreadKey);

  useEffect(() => {
    if (sideThreadKeyRef.current === sideThreadKey) return;
    sideThreadKeyRef.current = sideThreadKey;
    setText("");
    onComposerTextChange?.("");
    const el = textareaRef.current;

    if (el) {
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.focus();
    }
  }, [sideThreadKey, onComposerTextChange]);

  const fastForwardMorph = useCallback(() => {
    morphRef.current?.speedUp(CORE_INPUT_MORPH_FAST_FORWARD_RATE);
  }, []);

  const isSubmitBlocked = () =>
    disabled ||
    (!queueEnabled &&
      (statusRef.current === "submitted" ||
        statusRef.current === "streaming" ||
        (pendingSendRef.current !== null && pendingSendRef.current.threadId === chatId)));

  // Scrolling over CoreInput (the draft, its padding, the settings panel) stays in CoreInput.
  useContainedScroll(morphRootRef);

  // The commands this surface runs, for the slash menu (Markdown formatting is always offered).
  const menuCommands = useMemo(
    () =>
      Object.keys(slashCommands ?? {}).flatMap((name) => {
        const details = SLASH_COMMAND_DETAILS[name];

        return details && slashCommands?.[name]
          ? [{ kind: "app" as const, id: name, ...details }]
          : [];
      }),
    [slashCommands]
  );

  const matchSlashCommand = (raw: string) => {
    const command = parseSlashCommand(raw);
    const run = command ? slashCommands?.[command.name] : undefined;

    return command && run ? { run, argument: command.argument } : null;
  };

  const handleSubmitCapture = (event: FormEvent<HTMLFormElement>) => {
    // The send key dispatches synchronously; PromptInput calls `handleSubmit` after an await.
    submitViaKeyRef.current = isComposerKeySubmit();
    // Commands never send to the thread, so a busy thread must not swallow them.
    if (matchSlashCommand(textareaRef.current?.value ?? text)) return;
    if (!isSubmitBlocked()) return;
    // Block before PromptInput clears text or converts and removes attachments.
    event.preventDefault();
    event.stopPropagation();
  };

  const handleSubmit = (message: PromptInputMessage, event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Use form payload first; fallback to current input state (covers FormData quirks e.g. when no PromptInputProvider)
    const textFromForm = (message.text ?? "").trim();
    const textFromState = text.trim();
    const textToSend = textFromForm || textFromState || (textareaRef.current?.value ?? "").trim();
    const slashCommand = matchSlashCommand(textToSend);
    const viaKey = submitViaKeyRef.current;

    submitViaKeyRef.current = false;

    if (slashCommand) {
      flushSync(() => {
        setText("");
        onComposerTextChange?.("");
      });
      clearDraftOnSend();
      if (slashCommand.run(slashCommand.argument) !== false) {
        lessonSignals.emit({ type: "slash", name: parseSlashCommand(textToSend)?.name ?? "" });
      }

      return;
    }

    // File conversion can finish after status changes, or before React publishes the first send.
    if (isSubmitBlocked()) return;
    const hasText = Boolean(textToSend);
    const hasAttachments = Boolean(message.files?.length) || threadReferences.length > 0;

    if (!(hasText || hasAttachments)) {
      return;
    }

    const finalText =
      [textToSend, ...threadReferences.map(threadReferenceMarker)].filter(Boolean).join("\n\n") ||
      "Sent with attachments";

    // Sending mid-morph sends the settings being morphed to; finishing writes the refs now.
    morphRef.current?.finish();
    const settled = settingsRef.current;
    const submission = queueEnabled ? null : { threadId: chatId };

    if (submission) {
      pendingSendRef.current = submission;
      setPendingSend(submission);
    }

    // Disarm blank-chat auto-delete before clearing the composer. AI SDK appends the
    // user message before status flips to "submitted"; an unmount in that window must
    // not treat this thread as an abandoned blank chat.
    isBlankChatRef.current = false;

    // An earlier failure must not read as this send's, or its text would return to the composer.
    clearError?.();
    onErrorCleared?.();

    // Store the text of the recently sent message for failed/aborted sends (ref = no race with effect)
    recentlySentTextRef.current = finalText;
    setRecentlySentText(finalText);

    flushSync(() => {
      setText("");
      setThreadReferences([]);
      onComposerTextChange?.("");
      if (enableMarkdownInputPreview) {
        setInputMarkdownMode("edit");
      }
    });

    if (queueEnabled) {
      // Multi-mode: enqueue only — server dispatches when idle + budget allows.
      // Attachments are not queued yet (open question); text path stays free.
      void messageQueue.enqueue(
        finalText,
        {
          model: ChatModels.find((m) => m.id === settled.modelId) ?? model,
          effort: settled.effort,
          webSearch: settled.webSearch,
          memory: settled.memories,
          speechFriendly: settled.speechFriendly,
          experience,
          messageSearch: true,
        },
        queueTargetAgentId
      );
    } else {
      void sendMessage({
        text: finalText,
        files: message.files,
      })
        .finally(() => {
          if (pendingSendRef.current !== submission) return;
          pendingSendRef.current = null;
          setPendingSend(null);
        })
        .catch(() => {
          // The chat owner reports SDK errors; always release the synchronous send guard.
        });
    }

    diagramNodeLinks?.clearLinks();
    clearDraftOnSend();
    lessonSignals.emit({ type: "sent", via: viaKey ? "key" : "button", text: textToSend });
  };

  // Restored prefs may hold an admin-only model; downgrade once admin status resolves.
  useEffect(() => {
    if (isAdmin === false && model.adminOnly) {
      applySettings({ ...settingsRef.current, modelId: defaultModel.id });
    }
  }, [isAdmin, model, defaultModel, applySettings]);

  const handleModelSelection = useCallback(
    (id: string) => {
      // Find the model object among the models this user may select
      const selectedModel = selectableModels.find((modelObj) => modelObj.id === id);

      if (selectedModel) commitUserChange({ modelId: selectedModel.id });
    },
    [selectableModels, commitUserChange]
  );

  const handleEffortSelection = useCallback(
    (id: string) => {
      const selectedEffort = CHAT_EFFORT_LEVELS.find((row) => row.id === id);

      if (!selectedEffort) return;
      commitUserChange({ effort: selectedEffort.id });
    },
    [commitUserChange]
  );

  const routedAutoPreview = useAutoModelPreview({
    enableNetworkPreview: !labPreview,
    selectedModelId: model.id,
    text,
    experience,
    webSearch: useWebSearch,
    memory: useMemories,
  });
  // A pinned thread intent replaces Auto's per-draft guess: the server will use this model.
  const pinnedAutoModel =
    threadTuning?.enabled && isAutoModelSelectorId(model.id) ? threadTuning.pinned : null;
  const autoModelPreview = useMemo(
    () =>
      pinnedAutoModel
        ? {
            ...routedAutoPreview,
            decision: {
              ...routedAutoPreview.decision,
              routedModelId: pinnedAutoModel.modelId,
              routedModelLabel: formatCompactModelLabel(pinnedAutoModel.modelName),
              routedModelFullTitle: pinnedAutoModel.modelName,
              reason: `Pinned for "${pinnedAutoModel.label}"`,
            },
          }
        : routedAutoPreview,
    [routedAutoPreview, pinnedAutoModel]
  );

  const handleInputChange: ChangeEventHandler<HTMLTextAreaElement> = useCallback(
    (e) => {
      const v = e.target.value;

      setText(v);
      autoModelPreview.notifyKeystroke();
      onComposerTextChange?.(v);
    },
    [autoModelPreview, onComposerTextChange]
  );

  // Steer: one guard shared by Cmd/Ctrl+Enter, the inline button, and the compact tab.
  const runSecondarySubmit = useCallback(() => {
    const raw = (textareaRef.current?.value ?? text).trim();

    if (!onSecondarySubmit || !raw || secondarySubmitDisabled || secondarySubmitPending) return;
    void onSecondarySubmit(raw);
  }, [onSecondarySubmit, secondarySubmitDisabled, secondarySubmitPending, text]);

  const steer = useMemo<SteerAction | null>(
    () =>
      onSecondarySubmit
        ? {
            label: secondarySubmitLabel,
            pending: secondarySubmitPending,
            available: !secondarySubmitDisabled && !secondarySubmitPending && Boolean(text.trim()),
            run: runSecondarySubmit,
          }
        : null,
    [
      onSecondarySubmit,
      runSecondarySubmit,
      secondarySubmitDisabled,
      secondarySubmitLabel,
      secondarySubmitPending,
      text,
    ]
  );

  const composerStatus = queueEnabled
    ? "ready"
    : pendingSend !== null && pendingSend.threadId === chatId && status === "ready"
      ? "submitted"
      : // An error must not lock the composer: with something to send, the button sends it.
        status === "error" && (text.trim() || threadReferences.length > 0)
        ? "ready"
        : status;
  const showSentShimmer =
    !queueEnabled &&
    sentMessageShimmer === true &&
    (status === "submitted" || status === "streaming");
  const sentDisplaySource = recentlySentText || recentlySentTextRef.current;
  const sentDisplayText = truncateSentMessageDisplay(sentDisplaySource);
  const composerBodyMeasureClass =
    "w-full min-h-11 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-base text-foreground md:text-sm";

  const renderComposerBody = () => {
    if (showSentShimmer) {
      return (
        <div aria-live="polite" className="w-full min-w-0 max-w-full px-3 py-3" role="status">
          <span className="sr-only">Sending message</span>
          <ShinyText as="div" className={composerBodyMeasureClass} text={sentDisplayText} />
        </div>
      );
    }

    if (enableMarkdownInputPreview && inputMarkdownMode === "preview") {
      return (
        <>
          <input name="message" type="hidden" value={text} />
          <div
            aria-label="Markdown preview"
            className={cn(
              "w-full min-w-0 max-w-full min-h-11 max-h-40 overflow-y-auto overflow-x-auto px-3 py-3 text-base md:text-sm",
              "prose prose-sm dark:prose-invert max-w-full text-foreground",
              "[&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto",
              "[&_img]:max-w-full [&_img]:h-auto"
            )}
            role="region"
          >
            {text.trim() ? (
              <ChatMessageMarkdown
                content={text}
                id="arcadia-composer-markdown-preview"
                wrapCodeBlocks
              />
            ) : (
              <p className="text-muted-foreground not-prose m-0">Nothing to preview</p>
            )}
          </div>
        </>
      );
    }

    const editBody = (
      <ComposerEditor
        aria-label={variant === "stage-beta" ? "Message Organic" : undefined}
        className={cn(
          // The corner badge widens to show the draft's token count; the full layout wraps text
          // before it. The compact row keeps the badge in its settings panel instead.
          composerDraftClassName({
            condensed: useCondensedLayout,
            reserveBudget: Boolean(showContextBudget && text.trim()),
          }),
          variant === "compact" && "[&_.editor-surface]:max-h-24"
        )}
        disabled={variant === "stage-beta" ? disabled : false}
        maxLength={variant === "stage-beta" ? 7800 : undefined}
        commands={menuCommands}
        textareaRef={textareaRef}
        value={text}
        {...(placeholder ? { placeholder } : {})}
        onChange={handleInputChange}
        onModEnter={onSecondarySubmit ? runSecondarySubmit : undefined}
        submitBinding={submitBinding}
        onSubmitPendingChange={setSubmitPending}
        onPasteCapture={(event) => {
          const id = parseThreadPointer(event.clipboardData.getData("text/plain"));

          if (!id || threadReferences.length >= (variant === "stage-beta" ? 3 : 8)) return;
          // A story has no threads to look up; the pointer stays plain text.
          if (labPreview) return;
          event.preventDefault();
          event.stopPropagation();
          addThreadReference(id);
        }}
        onEditor={setComposerEditor}
        onMenuOpenChange={setSlashMenuOpen}
        onSelect={autoModelPreview.notifySelectionOrCursorMove}
      />
    );

    return editBody;
  };

  const useCondensedLayout = fixedCompact || isCondensed;
  // Which footer controls render, and where. The rules live in footer/footer-placement.ts.
  const footerPlacement = resolveFooterPlacement({
    condensed: useCondensedLayout,
    compact: variant === "compact",
    personaEnabled,
    hideWebMemorySpeechToggles,
    hasSpeechFriendly: Boolean(useSpeechFriendlyRef),
    hasMarkdownPreview: enableMarkdownInputPreview,
    previewingMarkdown: inputMarkdownMode === "preview",
    hasSteer: Boolean(onSecondarySubmit),
    showContextEffort,
    hasAttachments: variant !== "stage-beta",
    hasThreadReferences: !labPreview,
  }); // Compact: one line until the draft needs more room, then stacked (see the reflow design doc).
  const stacked = useComposerReflow(toolsRef, composerEditor, {
    enabled: useCondensedLayout,
    forced: (enableMarkdownInputPreview && inputMarkdownMode === "preview") || showSentShimmer,
  });

  const controlsValue = useMemo<CoreInputControlsValue>(
    () => ({
      showLabels,
      useCondensedLayout,
      useWebSearch,
      setUseWebSearch: setUseWebSearchFromUser,
      useMemories,
      setUseMemories: setUseMemoriesFromUser,
      useSpeechFriendly,
      setUseSpeechFriendly: setUseSpeechFriendlyFromUser,
      inputMarkdownMode,
      setInputMarkdownMode,
      model,
      selectableModels,
      onModelChange: handleModelSelection,
      effort,
      onEffortChange: handleEffortSelection,
      showContextEffort,
      contextEffort,
      onContextEffortChange: handleContextEffortChange,
      autoModelPreview,
      threadTuning: threadTuning?.enabled
        ? {
            show: isAutoModelSelectorId(model.id),
            active: threadTuning.panelOpen,
            pinnedLabel: threadTuning.pinned?.label,
            onEdit: threadTuning.onEdit,
          }
        : undefined,
    }),
    [
      showLabels,
      useCondensedLayout,
      useWebSearch,
      setUseWebSearchFromUser,
      useMemories,
      setUseMemoriesFromUser,
      useSpeechFriendly,
      setUseSpeechFriendlyFromUser,
      inputMarkdownMode,
      model,
      selectableModels,
      handleModelSelection,
      effort,
      handleEffortSelection,
      showContextEffort,
      contextEffort,
      handleContextEffortChange,
      autoModelPreview,
      threadTuning,
    ]
  );

  const contextBudgetControl =
    showContextBudget && !sideThreadKey ? (
      <ContextBudgetIndicator
        chatId={chatId}
        chatStyle={chatStyle}
        draftText={text}
        experience={experience}
        memoryEnabled={useMemories}
        messageSearchEnabled
        modelId={pinnedAutoModel?.modelId ?? model.id}
        refreshKey={contextBudgetRefreshKey}
        speechFriendly={useSpeechFriendly}
        streamBudget={streamContextBudget}
        partialHistory={partialHistory}
        threadMessages={threadMessages}
        webSearchEnabled={useWebSearch}
      />
    ) : null;

  // The compact send wears the Lumen chip; the full footer keeps its own submit treatment.
  const SubmitButton = useCondensedLayout && !personaActive ? LumenSubmit : PromptInputSubmit;
  const submitControl = (
    <SubmitButton
      // Spread only when set: an explicit `aria-label={undefined}` would override the button's
      // own "Submit"/"Abort" label, which PromptInputSubmit applies before `...props`.
      {...(variant === "stage-beta"
        ? {
            "aria-label":
              composerStatus === "submitted" || composerStatus === "streaming"
                ? "Organic is responding"
                : "Send message",
          }
        : personaActive && status === "ready"
          ? { "aria-label": "Send to Artist assistant" }
          : {})}
      {...submitKeyButtonProps}
      // Composer lessons point their cue at this (see `composer-lesson-layer.tsx`).
      data-lesson-target="send"
      className={cn(
        submitVariant === "organic-glass" &&
          variant !== "stage-beta" &&
          !personaActive &&
          organicGlassSubmitClassName,
        personaActive && "overflow-hidden rounded-lg bg-transparent p-0 hover:bg-transparent",
        useCondensedLayout &&
          (personaActive ? cn(glass({ chip: true }), COMPACT_SUBMIT_CLASS) : COMPACT_SUBMIT_CLASS)
      )}
      variant={personaActive ? "ghost" : undefined}
      // Multi-mode: always submit (never stop). Default: keep stop available while streaming.
      disabled={
        variant === "stage-beta"
          ? disabled ||
            composerStatus === "submitted" ||
            composerStatus === "streaming" ||
            (!text.trim() && threadReferences.length === 0)
          : queueEnabled
            ? (!text.trim() && threadReferences.length === 0) || disabled
            : (!text && !status && threadReferences.length === 0) || disabled
      }
      status={variant === "stage-beta" ? "ready" : composerStatus}
      stop={variant === "stage-beta" || queueEnabled ? undefined : stop}
    >
      {variant === "stage-beta" ? (
        // Stage never stops a send, so it shows only the arrow and the working ring.
        <SubmitGlyph
          size={useCondensedLayout ? 18 : undefined}
          state={
            composerStatus === "submitted" || composerStatus === "streaming" ? "working" : "arrow"
          }
        />
      ) : personaActive ? (
        // The persona's visual is where its reply comes from: idle, deciding, then speaking.
        <PersonaSpark
          pulseKey={persona?.lastReceipt?.at ?? null}
          size={32}
          state={
            queueEnabled || status === "ready" || status === "error"
              ? "idle"
              : status === "submitted"
                ? "deciding"
                : "speaking"
          }
        />
      ) : undefined}
    </SubmitButton>
  );

  const composerBody = (
    <PromptInputBody>
      {draftRestored ? (
        <span className="sr-only" aria-live="polite">
          Draft restored
        </span>
      ) : null}
      {renderComposerBody()}
    </PromptInputBody>
  );

  const composer = (
    <PromptInput
      aria-busy={showSentShimmer ? true : undefined}
      data-dim-background
      data-onboarding-composer-busy={
        text.trim() ||
        disabled ||
        sideThreadKey ||
        pendingSend ||
        status === "submitted" ||
        status === "streaming"
          ? ""
          : undefined
      }
      globalDrop={variant !== "stage-beta"}
      multiple
      maxFiles={variant === "stage-beta" ? 0 : undefined}
      className={cn("z-40 w-full min-w-0", useCondensedLayout && "core-input-condensed", className)}
      onClick={(event) => focusDraftFromShell(event.target, composerEditor)}
      onSubmit={handleSubmit}
      onSubmitCapture={handleSubmitCapture}
    >
      {contextBudgetControl && !useCondensedLayout ? (
        <div className="absolute right-1.5 top-1 z-20">{contextBudgetControl}</div>
      ) : null}

      {/* Carries no padding of its own: the attachment rail brings `p-3`, and an
          empty header would otherwise reserve a blank band above the textarea. */}
      <PromptInputHeader className="p-0">
        {threadReferences.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-3 pt-3">
            {threadReferences.map((id) => (
              <ThreadReferenceCard
                key={id}
                id={id}
                onRemove={() =>
                  setThreadReferences((current) => current.filter((item) => item !== id))
                }
              />
            ))}
          </div>
        ) : null}
        <PromptInputAttachments>
          {(attachment) => <PromptInputAttachment data={attachment} />}
        </PromptInputAttachments>
        {diagramNodeLinks && diagramNodeLinks.links.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-3 pt-3">
            {diagramNodeLinks.links.map((link) => (
              <DiagramNodeChip
                key={link.id}
                link={link}
                onRemove={() => diagramNodeLinks.removeLink(link.id)}
              />
            ))}
          </div>
        ) : null}
      </PromptInputHeader>

      <div
        ref={useCondensedLayout ? toolsRef : undefined}
        className={useCondensedLayout ? "core-input-compact-row" : "contents"}
        data-expanded={useCondensedLayout ? (stacked ? "true" : "false") : undefined}
      >
        {useCondensedLayout ? (
          <div className={cn(COMPACT_ROW_BAND, "core-input-reflow-lead")} data-reflow="lead">
            <CoreInputOptions
              presentation={presentation}
              slashMenuOpen={slashMenuOpen}
              placement={footerPlacement}
              ready={settingsReady}
              contextBudget={contextBudgetControl}
              onOpenChange={
                lessons ? (open) => lessonSignals.emit({ type: "options", open }) : undefined
              }
            />
          </div>
        ) : null}
        {useCondensedLayout ? (
          <div
            className={cn("core-input-reflow-area", !stacked && COMPACT_ROW_LINE)}
            data-reflow="area"
          >
            {composerBody}
          </div>
        ) : (
          composerBody
        )}
        {useCondensedLayout ? (
          <>
            <div className={cn(COMPACT_ROW_BAND, "core-input-reflow-trail")} data-reflow="trail">
              {footerPlacement.addFiles !== "hidden" ||
              footerPlacement.threadClipboard !== "hidden" ? (
                <ComposerAddFilesButton
                  files={footerPlacement.addFiles !== "hidden"}
                  onThreadReference={
                    footerPlacement.threadClipboard !== "hidden" ? addThreadReference : undefined
                  }
                />
              ) : null}
              {voiceControl ??
                (footerPlacement.mic !== "hidden" ? (
                  <ComposerMicButton textareaRef={textareaRef} onTranscriptionChange={setText} />
                ) : null)}
            </div>
            <div className={cn(COMPACT_ROW_BAND, "core-input-reflow-send")} data-reflow="send">
              {/* No room for the hint here (the send button's title names the key), but a
                  sequence's second step is still announced. */}
              {submitBinding ? (
                <SubmitKeyHint
                  binding={submitBinding}
                  className="sr-only"
                  pending={submitPending}
                />
              ) : null}
              {submitControl}
            </div>
          </>
        ) : null}
      </div>
      {!useCondensedLayout ? (
        <CoreInputFooter
          locked={Boolean(disabled) || showSentShimmer}
          placement={footerPlacement}
          settingsReady={settingsReady}
          featureTip={featureHints && !lessons && status === "ready" && text.trim().length === 0}
          steer={steer}
          submit={
            submitBinding ? (
              <>
                <SubmitKeyHint binding={submitBinding} pending={submitPending} />
                {submitControl}
              </>
            ) : (
              submitControl
            )
          }
          textareaRef={textareaRef}
          toolsRef={toolsRef}
          voiceControl={voiceControl}
          onDictation={setText}
          onThreadReference={addThreadReference}
        />
      ) : null}
    </PromptInput>
  );

  // Keep the prompt shell mounted when Memory changes so the draft, open settings, and
  // shell-width observer survive toggling a setting in the compact options panel.
  // Compact steer: a tab in the strip above the shell, beside the live voice bar's drawer.
  const tabSteer = useCondensedLayout && footerPlacement.steer === "tab" ? steer : null;

  // Memory on: the rim breathes (classic and Next). Memory off: classic shows no rim; Next lights
  // it on focus, and on hover in dark (editor-focus-lumen, composer-editor.css).
  // On a direct thread load, measure the glow after the hidden editor has picked its
  // real row layout. The server's wide shell can be taller than a phone's entire dock.
  const shell = (
    <HomeComposerLumenShell
      className={next && !useMemories ? "editor-focus-lumen" : "core-input-memory-lumen"}
      enabled={(next || useMemories) && (!chatId || hydrated)}
    >
      {composer}
    </HomeComposerLumenShell>
  );

  return (
    <CoreInputControlsProvider value={controlsValue}>
      {/* Positioning context for the live voice drawer; layout-neutral otherwise. Touching
          the composer mid-morph fast-forwards the morph (see morph-timing). */}
      <div
        ref={morphRootRef}
        className="relative z-40 w-full min-w-0"
        data-core-input-morph={morphing ? "running" : undefined}
        data-core-input-presentation={presentation}
        data-core-input-root=""
        style={{ "--core-input-morph-pulse-ms": `${CORE_INPUT_MORPH_PULSE_MS}ms` } as CSSProperties}
        onKeyDownCapture={fastForwardMorph}
        onPointerDownCapture={fastForwardMorph}
      >
        {queueEnabled ? (
          <MessageSendQueueStrip
            budget={messageQueue.budget}
            className="mb-2"
            items={messageQueue.items}
          />
        ) : null}
        {tabSteer ? (
          <CoreInputStrip includePending={variant === "stage-beta"}>
            <CoreInputSteerTab locked={Boolean(disabled) || showSentShimmer} steer={tabSteer} />
          </CoreInputStrip>
        ) : (
          <CoreInputVoiceDrawerSlot includePending={variant === "stage-beta"} />
        )}
        {/* The options panel portals here, outside the lumen shell so its backdrop blur sees the
            page. See `.core-input-options-panel` for how its level relates to the shell's. */}
        <div className="contents" data-core-input-panel-slot="" />
        {/* The shell's own level inside the CoreInput root (itself z-40 in the app). The options
            panel sits one step below this. */}
        <div className="relative z-10">
          {shell}
          {morphing ? <span aria-hidden className="core-input-morph-sheen" /> : null}
        </div>
        {lessons && variant !== "stage-beta" ? (
          <ComposerLessonLayer
            {...lessons}
            binding={submitBinding}
            condensed={useCondensedLayout}
            draftEmpty={text.trim().length === 0}
            signals={lessonSignals}
            status={status ?? "ready"}
            threadKey={sideThreadKey ?? chatId ?? null}
          />
        ) : null}
      </div>
    </CoreInputControlsProvider>
  );
};
