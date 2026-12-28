"use client";

import type { SandboxStage } from "@/components/sandbox/SandboxWorkspace";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic, X } from "lucide-react";

import { LabPanel, PanelSection, SegmentedRow } from "../lab-panel";
import { ThreadPreview } from "../thread-preview";

import { RichComposer } from "./rich-composer";

import { ComposerActionButton } from "@/components/chat/composer-action-button";
import {
  CoreInputControlsProvider,
  type CoreInputControlsValue,
  type InputMarkdownMode,
} from "@/components/chat/core-input/core-input-context";
import { ComposerAddFilesButton } from "@/components/chat/core-input/controls/add-files-button";
import { CoreInputOptions } from "@/components/chat/core-input/core-input-options";
import "@/components/chat/core-input/compact.css";
import { EDITOR_FIXTURES } from "@/components/chat/core-input/editor/editor-model";
import "@/components/chat/core-input/editor/composer-editor.css";
import { resolveFooterPlacement } from "@/components/chat/core-input/footer/footer-placement";
import { HomeComposerLumenShell } from "@/components/chat/home-composer-lumen-shell";
import { homeComposerGlassSurface } from "@/components/design-system/primitives";
import { SandboxWorkspace } from "@/components/sandbox/SandboxWorkspace";
import {
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputProvider,
  usePromptInputController,
} from "@/components/third-party/ai-elements/prompt-input";
import { Button } from "@/components/third-party/ui/button";
import { DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";
import { DEFAULT_CONTEXT_EFFORT, type ContextEffortLevel } from "@/lib/memory/context-effort";
import { getSelectableChatModels } from "@/lib/schemas/chat";
import {
  CHAT_EFFORT_LEVELS,
  DEFAULT_CHAT_EFFORT,
  type ChatEffortLevel,
} from "@/lib/schemas/chat-effort";
import { cn } from "@/lib/utils";

const SIMULATED_REPLY_MS = 1800;
const WIDTHS = [
  { value: "375", label: "Phone" },
  { value: "768", label: "Tablet" },
  { value: "1024", label: "Desktop" },
] as const;

const optionsPlacement = resolveFooterPlacement({
  condensed: true,
  compact: false,
  personaEnabled: false,
  hideWebMemorySpeechToggles: false,
  hasSpeechFriendly: true,
  hasMarkdownPreview: false,
  previewingMarkdown: false,
  hasSteer: false,
  showContextEffort: false,
  hasAttachments: true,
});

type EditorStageProps = {
  sidebar?: SandboxStage["sidebar"];
  /** Where the page shows the local-only notice; above the stage when there is no page. */
  noticeSlot?: HTMLElement | null;
};

/** Outside the lab's shell there is no button to open the controls, so they stay open. */
const STANDALONE_SIDEBAR = { id: "editor-stage-controls", label: "Lab controls", open: true };

type SubmittedDraft = { markdown: string; model: string; memory: boolean; files: string[] };

/** The product's attachment state and `+` menu need a PromptInput provider above them. */
export default function EditorStage({
  sidebar = STANDALONE_SIDEBAR,
  noticeSlot,
}: EditorStageProps) {
  return (
    <PromptInputProvider>
      <EditorStageBody noticeSlot={noticeSlot} sidebar={sidebar} />
    </PromptInputProvider>
  );
}

function EditorStageBody({
  sidebar,
  noticeSlot,
}: EditorStageProps & { sidebar: SandboxStage["sidebar"] }) {
  const [width, setWidth] = useState("768");
  const [fixture, setFixture] = useState<keyof typeof EDITOR_FIXTURES>("empty");
  const [revision, setRevision] = useState(0);
  const [toolsContainer, setToolsContainer] = useState<HTMLDivElement | null>(null);
  const [model, setModel] = useState(DEFAULT_COMPOSER_MODEL);
  const [effort, setEffort] = useState<ChatEffortLevel>(DEFAULT_CHAT_EFFORT);
  const [webSearch, setWebSearch] = useState(true);
  const [speechFriendly, setSpeechFriendly] = useState(false);
  const [inputMode, setInputMode] = useState<InputMarkdownMode>("edit");
  const [contextEffort, setContextEffort] = useState<ContextEffortLevel>(DEFAULT_CONTEXT_EFFORT);
  const [memory, setMemory] = useState(true);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(false);
  const [submitted, setSubmitted] = useState<SubmittedDraft | null>(null);
  const [status, setStatus] = useState("Local prototype. Nothing is sent to an AI.");
  const fileInput = useRef<HTMLInputElement>(null);
  const { attachments, __registerFileInput } = usePromptInputController();
  const files = useMemo(
    () => attachments.files.map((file) => file.filename ?? "file"),
    [attachments.files]
  );
  const submittedRef = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The product's `+` menu opens the file dialog through the provider; point it at our input.
  useEffect(() => {
    __registerFileInput(fileInput, () => fileInput.current?.click());
  }, [__registerFileInput]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  // A send lands at the end of the thread, so show it even after scrolling back.
  useEffect(() => {
    submittedRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [submitted]);
  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setBusy(false);
    setStatus("Stopped. Your draft is still in the editor.");
  }, []);
  const send = useCallback(
    (markdown: string) => {
      if (!markdown.trim()) return;
      setSubmitted({ markdown, model: model.name, memory, files: [...files] });
      setBusy(true);
      setStatus("Simulating a response…");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setBusy(false);
        setStatus("Simulation complete. Draft retained for comparison.");
      }, SIMULATED_REPLY_MS);
    },
    [model, memory, files]
  );

  const controls = useMemo<CoreInputControlsValue>(
    () => ({
      showLabels: true,
      useCondensedLayout: true,
      useWebSearch: webSearch,
      setUseWebSearch: setWebSearch,
      useMemories: memory,
      setUseMemories: setMemory,
      useSpeechFriendly: speechFriendly,
      setUseSpeechFriendly: setSpeechFriendly,
      inputMarkdownMode: inputMode,
      setInputMarkdownMode: setInputMode,
      model,
      selectableModels: getSelectableChatModels(false),
      onModelChange: (id) => {
        const next = getSelectableChatModels(false).find((entry) => entry.id === id);

        if (next) setModel(next);
      },
      effort,
      onEffortChange: (id) => {
        const next = CHAT_EFFORT_LEVELS.find((entry) => entry.id === id);

        if (next) setEffort(next.id);
      },
      showContextEffort: false,
      contextEffort,
      onContextEffortChange: setContextEffort,
    }),
    [webSearch, memory, speechFriendly, inputMode, model, effort, contextEffort]
  );

  const notice = (
    <p className="flex flex-wrap items-baseline gap-x-inline-sm text-xs text-muted-foreground">
      <span data-core-input-lab-next="">Next</span>
      <span aria-live="polite">{status}</span>
    </p>
  );

  return (
    <CoreInputControlsProvider value={controls}>
      {noticeSlot === undefined ? notice : noticeSlot ? createPortal(notice, noticeSlot) : null}
      <SandboxWorkspace
        composer={
          <div className="organic-composer relative z-40" data-core-input-root="">
            {/* Settings open upwards over the thread, as they do on a chat page. */}
            <div className="contents" data-core-input-panel-slot="" />
            <div className="relative z-10">
              <HomeComposerLumenShell className="editor-focus-lumen">
                <div
                  data-prompt-input-shell
                  className={cn(homeComposerGlassSurface, "editor-shell border border-border/60")}
                >
                  <PromptInputAttachments>
                    {(attachment) => <PromptInputAttachment data={attachment} />}
                  </PromptInputAttachments>
                  <RichComposer
                    key={revision}
                    busy={busy}
                    toolsOpen={Boolean(toolsContainer)}
                    toolsContainer={toolsContainer}
                    leading={
                      <CoreInputOptions
                        presentation="next"
                        placement={optionsPlacement}
                        ready={!busy && !voice}
                      />
                    }
                    trailing={
                      <div className="flex gap-inline-sm">
                        <input
                          ref={fileInput}
                          aria-label="Attach prototype files"
                          className="hidden"
                          multiple
                          type="file"
                          onChange={(event) => {
                            if (event.target.files) attachments.add(event.target.files);
                            event.target.value = "";
                          }}
                        />
                        <ComposerAddFilesButton />
                        <ComposerActionButton
                          aria-label={voice ? "Return to draft" : "Simulate Speak live bar"}
                          aria-pressed={voice}
                          disabled={busy}
                          engaged={voice}
                          rimPulse={voice}
                          type="button"
                          onClick={() => setVoice((live) => !live)}
                        >
                          {voice ? (
                            <X aria-hidden className="size-4" />
                          ) : (
                            <Mic aria-hidden className="size-4" />
                          )}
                        </ComposerActionButton>
                      </div>
                    }
                    initialMarkdown={EDITOR_FIXTURES[fixture]}
                    voice={voice}
                    onSend={send}
                    onStop={stop}
                  />
                </div>
              </HomeComposerLumenShell>
            </div>
          </div>
        }
        sidebar={
          <LabPanel>
            <PanelSection title="Editing">
              <div ref={setToolsContainer} />
            </PanelSection>
            <PanelSection
              title="Viewport"
              hint="Stage width presets; the screen can still narrow them."
            >
              <SegmentedRow
                label="Stage width"
                options={WIDTHS}
                value={width}
                onChange={setWidth}
              />
            </PanelSection>
            <PanelSection title="Draft fixtures" hint="Replaces the draft and resets history.">
              <div className="flex flex-wrap gap-inline-sm">
                {(Object.keys(EDITOR_FIXTURES) as Array<keyof typeof EDITOR_FIXTURES>).map(
                  (name) => (
                    <Button
                      key={name}
                      className="min-h-11 capitalize"
                      disabled={busy || voice}
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setFixture(name);
                        setRevision((value) => value + 1);
                      }}
                    >
                      {name}
                    </Button>
                  )
                )}
              </div>
            </PanelSection>
            <PanelSection title="Try it">
              <ul className="list-disc space-y-stack-xs pl-4 text-xs leading-relaxed text-muted-foreground">
                <li>/code, /list, /quote, /heading — arrows + Enter, or tap.</li>
                <li>
                  Editing panel for format / Markdown source; <code>```ts</code> then Enter for a
                  code block.
                </li>
                <li>Open settings or change width with a selection held.</li>
                <li>Mic simulates a live bar; draft is held, no mic connected.</li>
                <li>
                  Enter sends on desktop; Shift+Enter breaks. Code / touch keep Enter for editing.
                </li>
              </ul>
            </PanelSection>
            <PanelSection title="Boundaries">
              <p className="text-xs leading-relaxed text-muted-foreground">
                Local only — no model calls, uploads, or persistence. Production CoreInput is
                unchanged. Tiptap Markdown is beta; restore a source snapshot if serialization
                shifts.
              </p>
            </PanelSection>
          </LabPanel>
        }
        stage={{ label: "Sample thread", maxWidthPx: Number(width), startAtEnd: true, sidebar }}
      >
        <ThreadPreview />
        {submitted ? (
          <section
            ref={submittedRef}
            aria-label="Last submitted Markdown"
            className="mb-stack-lg scroll-mb-stack-lg min-w-0 rounded-xl border border-border/60 p-inset-md"
          >
            <h2 className="text-sm font-medium">Last submitted Markdown</h2>
            <p className="mt-stack-xs text-xs text-muted-foreground">
              {submitted.model} · memory {submitted.memory ? "on" : "off"} ·{" "}
              {submitted.files.length} local attachment(s)
            </p>
            <pre className="mt-stack-md whitespace-pre-wrap break-words text-xs leading-relaxed">
              {submitted.markdown}
            </pre>
          </section>
        ) : null}
      </SandboxWorkspace>
    </CoreInputControlsProvider>
  );
}
