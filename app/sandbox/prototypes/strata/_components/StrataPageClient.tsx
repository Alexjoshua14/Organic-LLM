"use client";

import type { StrataPageWithSections, StrataSourceComposerSettings } from "@/lib/schemas/strata";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { StrataAssistantPanel } from "./StrataAssistantPanel";
import { StrataReadOnlyPage } from "./StrataReadOnlyPage";
import { StrataShell } from "./StrataShell";
import { StrataWorkspace } from "./StrataWorkspace";
import { useStrataEmbed } from "./strata-shell/strata-embed";

import {
  getStrataAssistantPersona,
  type StrataAssistantPersonaId,
  type StrataAssistantToolDefaults,
} from "@/lib/personas/strata-assistant";
import { Button } from "@/components/third-party/ui/button";
import { getLocalStrataPage, getLocalOnlyMode, setLocalOnlyMode } from "@/lib/strata/local-store";
import { acceptStrataRevision } from "@/lib/strata/revision";
import { resolveEditorStart, type EditorStart } from "@/lib/strata/editor-document";
import { parseSourceComposerSettings } from "@/lib/strata/text-sources";
import { useVoiceScreenContext } from "@/hooks/use-voice-screen-context";

type PageProps = {
  initialData: StrataPageWithSections;
  dbAvailable: boolean;
};

export function StrataPageClient({
  readOnly = false,
  ...props
}: PageProps & { readOnly?: boolean }) {
  const embed = useStrataEmbed();

  if (embed?.kind === "sample") return <ReadyPage {...props} initialLocalOnly />;

  return readOnly ? <StrataReadOnlyPage {...props} /> : <EditableStrataPage {...props} />;
}

function EditableStrataPage(props: PageProps) {
  const embed = useStrataEmbed();
  const stage = embed?.kind === "stage" ? embed : null;
  const previous = stage?.previousSynced;
  const reviewDevice = stage?.reviewDevice;
  const [start, setStart] = useState<EditorStart | null>(null);
  const [initial] = useState(props.initialData);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let active = true;

    async function open() {
      try {
        const localOnly = getLocalOnlyMode(initial.page.id);
        const device = await getLocalStrataPage(initial.page.id);

        if (!active) return;
        if (
          props.dbAvailable &&
          !initial.page.id.startsWith("local-") &&
          (!acceptStrataRevision(initial.page) ||
            (device?.page.owner_id === initial.page.owner_id &&
              (device.page.revision ?? 0) > (initial.page.revision ?? 0)))
        ) {
          setStale(true);

          return;
        }
        // An acknowledged backup of the editor we just left is safe to advance. A draft
        // changed by another tab still goes through the normal device-copy chooser.
        const sameBackup =
          previous &&
          device &&
          !localOnly &&
          previous.page.id === device.page.id &&
          previous.page.owner_id === device.page.owner_id &&
          resolveEditorStart(previous, device, true, false).kind === "ready";
        const choice = resolveEditorStart(
          initial,
          sameBackup ? null : device,
          props.dbAvailable,
          localOnly && !reviewDevice
        );

        setStart(choice.kind === "ready" && localOnly ? { ...choice, localOnly } : choice);
      } catch {
        if (active)
          setStart({
            kind: "unavailable",
            message:
              "Couldn’t open the device copy. Check browser storage and reload. Your saved page has not been changed.",
          });
      }
    }
    void open();

    return () => {
      active = false;
    };
  }, [initial, props.dbAvailable, previous, reviewDevice]);

  const pending = stage?.update;

  useEffect(() => {
    if (pending && start?.kind !== "ready") pending.open();
  }, [pending, start?.kind]);

  if (stale)
    return (
      <div className="m-auto space-y-stack-sm">
        <p role="alert">
          This page is older than a version you already opened. Reload to get the latest copy.
        </p>
        <Button onClick={embed?.kind === "stage" ? embed.retry : () => window.location.reload()}>
          Reload page
        </Button>
      </div>
    );

  if (start?.kind === "ready") {
    return <ReadyPage {...props} initialData={start.data} initialLocalOnly={start.localOnly} />;
  }

  return (
    <div className="mx-auto my-auto max-w-lg space-y-stack-lg overflow-y-auto p-inset-xl">
      {!start ? (
        <p role="status" className="text-sm text-muted-foreground">
          Opening page…
        </p>
      ) : (
        <>
          <h1 className="text-2xl font-medium">
            {start.kind === "different" ? "Which copy do you want to open?" : "Page unavailable"}
          </h1>
          {start.kind === "different" ? (
            <>
              <p className="text-sm leading-relaxed text-muted-foreground">
                This device has different edits. Opening the device copy pauses syncing. Editing the
                synced page replaces the backup on this device.
              </p>
              <div className="flex flex-col gap-stack-sm">
                <Button
                  className="min-h-11"
                  variant="outline"
                  onClick={() => {
                    try {
                      if (reviewDevice) setLocalOnlyMode(initial.page.id, false);
                      setStart({ kind: "ready", data: initial, localOnly: false });
                    } catch {
                      setStart({
                        kind: "unavailable",
                        message: "Check browser storage to resume syncing.",
                      });
                    }
                  }}
                >
                  Synced · {new Date(initial.page.updated_at).toLocaleString()}
                </Button>
                <Button
                  className="min-h-11"
                  variant="outline"
                  onClick={() => {
                    try {
                      setLocalOnlyMode(initial.page.id, true);
                      setStart({ kind: "ready", data: start.device, localOnly: true });
                    } catch {
                      setStart({
                        kind: "unavailable",
                        message: "Check browser storage to open the device copy.",
                      });
                    }
                  }}
                >
                  This device · {new Date(start.device.page.updated_at).toLocaleString()}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p role="alert" className="text-sm leading-relaxed">
                {start.message}
              </p>
              {props.dbAvailable && (
                <Button
                  variant="outline"
                  onClick={() => setStart({ kind: "ready", data: initial, localOnly: false })}
                >
                  Open synced copy
                </Button>
              )}
            </>
          )}
          {!embed && (
            <Button variant="ghost" asChild>
              <Link href="/sandbox/prototypes/strata">Back to Strata</Link>
            </Button>
          )}
        </>
      )}
    </div>
  );
}

// Stage already owns the voice surface. A tucked-away page must neither replace nor clear it.
function PageVoiceContext({ pageId }: { pageId: string }) {
  useVoiceScreenContext({ kind: "stratum", id: pageId });

  return null;
}

function ReadyPage({
  initialData,
  initialLocalOnly,
  dbAvailable,
}: PageProps & { initialLocalOnly: boolean }) {
  const [localOnly, setLocalOnly] = useState(initialLocalOnly);

  const embed = useStrataEmbed();

  const initialSettings = useMemo(
    () =>
      parseSourceComposerSettings(
        initialData.sections.raw_text.contentJson as Record<string, unknown> | null
      ),
    [initialData.sections.raw_text.contentJson]
  );

  const defaultPersona: StrataAssistantPersonaId =
    initialSettings?.assistantPersonaId &&
    ["remy", "spark", "aion", "prometheus"].includes(initialSettings.assistantPersonaId)
      ? initialSettings.assistantPersonaId
      : "prometheus";

  const personaDef = getStrataAssistantPersona(defaultPersona);
  const defaultTools = personaDef.getDefaultToolDefaults();

  const [personaId, setPersonaIdState] = useState<StrataAssistantPersonaId>(defaultPersona);
  const [tools, setToolsState] = useState<StrataAssistantToolDefaults>({
    toolMemory: initialSettings?.toolMemory ?? defaultTools.toolMemory,
    toolWebSearch: initialSettings?.toolWebSearch ?? defaultTools.toolWebSearch,
    toolMessageSearch: initialSettings?.toolMessageSearch ?? defaultTools.toolMessageSearch,
    toolKnowledgeSearch: initialSettings?.toolKnowledgeSearch ?? defaultTools.toolKnowledgeSearch,
  });

  const persistComposerRef = useRef<(patch: Partial<StrataSourceComposerSettings>) => void>(
    () => {}
  );

  const registerComposerPersist = useCallback(
    (fn: (patch: Partial<StrataSourceComposerSettings>) => void) => {
      persistComposerRef.current = fn;
    },
    []
  );

  const setPersonaId = useCallback((id: StrataAssistantPersonaId) => {
    setPersonaIdState(id);
    const next = getStrataAssistantPersona(id).getDefaultToolDefaults();

    setToolsState((prev) => ({
      ...prev,
      ...next,
    }));
  }, []);

  const setTools = useCallback((patch: Partial<StrataAssistantToolDefaults>) => {
    setToolsState((prev) => ({ ...prev, ...patch }));
  }, []);

  const assistantSession = useMemo<StrataPageAssistantSession>(
    () => ({
      personaId,
      setPersonaId,
      tools,
      setTools,
      persistComposerSettingsPatch: (patch) => {
        persistComposerRef.current(patch);
      },
    }),
    [personaId, setPersonaId, setTools, tools]
  );

  return (
    <StrataWorkspace
      enabled={dbAvailable && !localOnly}
      agentPanelTitle={getStrataAssistantPersona(personaId).shortLabel}
      agentPanel={
        <StrataAssistantPanel
          assistantSession={assistantSession}
          experience="strata_page"
          strataPageId={initialData.page.id}
        />
      }
    >
      {!embed && !localOnly && <PageVoiceContext pageId={initialData.page.id} />}
      <StrataShell
        assistantSession={assistantSession}
        dbAvailable={dbAvailable}
        initialData={initialData}
        initialLocalOnly={initialLocalOnly}
        onStorageModeChange={setLocalOnly}
        onRegisterComposerPersist={registerComposerPersist}
      />
    </StrataWorkspace>
  );
}
