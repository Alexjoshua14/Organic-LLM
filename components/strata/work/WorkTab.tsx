"use client";

import type { Dispatch, SetStateAction } from "react";
import type { StrataPageWithSections } from "@/lib/schemas/strata";
import type { Draft, Study, WorkDocument, WorkVersion } from "@/lib/strata/work/document";

import { useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowUpRight,
  ChefHat,
  MessageCircle,
  FileText,
  History,
  Palette,
  Pencil,
  Plus,
} from "lucide-react";

import { Action, actions, heading, muted, Note, panel } from "./controls";
import { ArtifactEditor, ArtifactPreview, Questions } from "./ArtifactEditor";
import { Cooking } from "./Cooking";
import { StudyCanvas } from "./StudyCanvas";
import { Sources } from "./Sources";

import { blankArtifact } from "@/lib/strata/work/artifacts";
import {
  activeSession,
  discardDraft,
  emptyWork,
  forkVersion,
  keepDraft,
  makeDraft,
  startSession,
  titleOf,
  updateSession,
  withWork,
  workFromSection,
} from "@/lib/strata/work/document";
import { removeClip, workSources } from "@/lib/strata/work/sources";

const WorkAssistant = dynamic(() => import("./WorkAssistant").then((m) => m.WorkAssistant), {
  loading: () => (
    <p role="status" className={muted}>
      Opening…
    </p>
  ),
});

type Sections = StrataPageWithSections["sections"];
type View = "start" | "draft" | "version" | "cook" | "history";

function startingView(doc: WorkDocument): View {
  if (activeSession(doc)) return "cook";
  if (doc.draft) return "draft";

  return doc.versions.length ? "version" : "start";
}

const date = (when: number) =>
  new Date(when).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Timeline({ doc, onView }: { doc: WorkDocument; onView: (id: string) => void }) {
  return (
    <section className="min-w-0 space-y-stack-lg">
      <h2 className={heading}>Versions and cooks</h2>
      {doc.versions
        .map((version, index) => (
          <div key={version.id} className={panel}>
            <button
              type="button"
              className="organic-focus flex min-h-11 w-full items-center justify-between gap-inline-md rounded-lg text-left font-medium wrap-anywhere"
              onClick={() => onView(version.id)}
            >
              Version {index + 1} · {titleOf(version.artifact)}
              <ArrowUpRight className="size-4 shrink-0" aria-hidden />
            </button>
            <p className={muted}>
              {date(version.keptAt)}
              {version.parentId &&
                ` · From version ${doc.versions.findIndex((v) => v.id === version.parentId) + 1}`}
            </p>
            {version.change && <p className="wrap-anywhere">{version.change}</p>}
            {doc.sessions
              .filter((s) => s.versionId === version.id)
              .map((s) => (
                <div key={s.id} className="space-y-stack-sm border-l pl-inset-md">
                  <p className={muted}>
                    {s.endedAt === undefined ? "Cooking" : "Cooked"} · {date(s.startedAt)}
                  </p>
                  {s.notes && <p className="whitespace-pre-wrap wrap-anywhere">{s.notes}</p>}
                </div>
              ))}
          </div>
        ))
        .reverse()}
    </section>
  );
}

function Start({
  onRecipe,
  onPlay,
  onNote,
}: {
  onRecipe: () => void;
  onPlay: () => void;
  onNote: () => void;
}) {
  return (
    <section className="space-y-stack-lg">
      <h2 className={heading}>What would you like to try?</h2>
      <div className="grid items-stretch gap-stack-md @xl:grid-cols-2">
        {(
          [
            [
              FileText,
              "Write a note",
              "Keep a thought, draft a story or try an alternative. You can always go back.",
              onNote,
            ],
            [
              ChefHat,
              "Start a recipe",
              "Write it in your own words. Cook one step at a time, then try a variation.",
              onRecipe,
            ],
            [
              Palette,
              "Play with color",
              "See how one swatch changes against two grounds. Keep it only if you like it.",
              onPlay,
            ],
          ] as const
        ).map(([Icon, label, hint, run]) => (
          <button
            key={label}
            type="button"
            className={`organic-focus organic-lumen-interactive text-left ${panel}`}
            onClick={run}
          >
            <Icon aria-hidden className="size-6" strokeWidth={1.5} />
            <span className="block font-medium">{label}</span>
            <span className={`block ${muted}`}>{hint}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function WorkTab({
  syncedPageId,
  sections,
  setSections,
  onAddSources,
}: {
  syncedPageId?: string;
  sections: Sections;
  setSections: Dispatch<SetStateAction<Sections>>;
  onAddSources: () => void;
}) {
  const doc = useMemo(
    () => workFromSection(sections.refined_text) ?? emptyWork(),
    [sections.refined_text]
  );
  const [asking, setAsking] = useState(false);
  const [undo, setUndo] = useState<Draft>();
  const [requestedView, setView] = useState<View>(() => startingView(doc));
  const view = requestedView === "start" && doc.draft ? "draft" : requestedView;
  const [selectedId, setSelectedId] = useState<string>();
  const [play, setPlay] = useState<{ study: Study; from?: WorkVersion }>();
  const viewport = useRef<HTMLDivElement>(null);
  const { versions, draft } = doc;
  const selected = versions.find((v) => v.id === selectedId) ?? versions.at(-1);
  const session = activeSession(doc);
  const pinned = session && versions.find((v) => v.id === session.versionId);
  const sources = useMemo(() => workSources(sections, doc.clips), [sections, doc.clips]);
  const update = (change: (current: WorkDocument) => WorkDocument) =>
    setSections((current) => {
      const previous = workFromSection(current.refined_text) ?? emptyWork();
      const next = change(previous);

      if (next === previous) return current;

      return { ...current, refined_text: withWork(current.refined_text, next) };
    });
  const show = (next: View, id?: string) => {
    setAsking(false);
    setSelectedId(id);
    setPlay(undefined);
    setView(next);
    viewport.current?.scrollTo({ top: 0 });
  };
  const edit = (next: Draft) => {
    setUndo(undefined);
    update((current) => ({ ...current, draft: next }));
  };
  const begin = (next: Draft) => {
    if (draft) return;
    edit(next);
    show("draft");
  };
  const playWith = (from?: WorkVersion) => {
    const artifact = from?.artifact ?? blankArtifact("study");

    if (artifact.kind === "study") setPlay({ study: artifact.study, from });
  };
  const currentVersion = view === "cook" ? pinned : view === "version" ? selected : undefined;
  const currentBase =
    view === "draft" ? draft : currentVersion ? forkVersion(currentVersion) : undefined;
  const noteVersionId = currentVersion?.id ?? currentBase?.parentId;
  const lastCook = doc.sessions.findLast(
    (s) => s.versionId === selected?.id && s.endedAt !== undefined
  );

  return (
    <div
      className="organic-lumen-scope min-h-0 flex-1 overflow-y-auto overscroll-contain"
      ref={viewport}
    >
      <div className="mx-auto max-w-5xl space-y-stack-xl pb-inset-lg">
        {asking && syncedPageId ? (
          <WorkAssistant
            pageId={syncedPageId}
            initial={currentBase}
            material={{
              direction: doc.direction,
              sources,
              observation: doc.sessions.findLast((s) => s.versionId === noteVersionId)?.notes,
            }}
            replacing={!!draft}
            onClose={() => show(view, selectedId)}
            onApply={(next) => {
              edit(next);
              setUndo(draft);
              show("draft");
            }}
          />
        ) : play ? (
          <div className="mx-auto max-w-2xl space-y-stack-lg">
            <p className={muted}>
              Just playing. This variation disappears when you leave unless you make it a draft.
            </p>
            <StudyCanvas study={play.study} onChange={(study) => setPlay({ ...play, study })} />
            <div className={actions}>
              <Action
                variant="default"
                onClick={() => {
                  const artifact = { kind: "study", study: play.study } as const;

                  begin(play.from ? { ...forkVersion(play.from), artifact } : makeDraft(artifact));
                }}
              >
                Make a draft
              </Action>
              <Action onClick={() => setPlay(undefined)}>Leave without saving</Action>
            </div>
          </div>
        ) : (
          <>
            {(draft || selected || syncedPageId) && (
              <nav className={actions} aria-label="Work">
                {syncedPageId && (!draft || view === "draft") && (
                  <Action onClick={() => setAsking(true)}>
                    <MessageCircle aria-hidden />
                    Ask Organic
                  </Action>
                )}
                {session && (
                  <Action
                    variant={view === "cook" ? "default" : "outline"}
                    onClick={() => show("cook")}
                  >
                    <ChefHat aria-hidden />
                    {view === "cook" ? "Cooking" : "Resume cooking"}
                  </Action>
                )}
                {draft && (
                  <Action
                    variant={view === "draft" ? "default" : "outline"}
                    onClick={() => show("draft")}
                  >
                    <Pencil aria-hidden />
                    Draft
                  </Action>
                )}
                {selected && (
                  <>
                    <Action
                      variant={
                        view === "version" && selected === versions.at(-1) ? "default" : "outline"
                      }
                      onClick={() => show("version")}
                    >
                      Latest
                    </Action>
                    <Action
                      variant={view === "history" ? "default" : "ghost"}
                      onClick={() => show("history")}
                    >
                      <History aria-hidden />
                      History
                    </Action>
                    {!draft && (
                      <Action variant="ghost" onClick={() => show("start")}>
                        <Plus aria-hidden />
                        New
                      </Action>
                    )}
                  </>
                )}
              </nav>
            )}
            {view === "cook" && session && pinned?.artifact.kind === "recipe" ? (
              <Cooking
                session={session}
                recipe={pinned.artifact.recipe}
                versionNumber={versions.indexOf(pinned) + 1}
                onChange={(patch) => update((current) => updateSession(current, session.id, patch))}
                onClose={(discard) => {
                  update((current) =>
                    discard
                      ? {
                          ...current,
                          sessions: current.sessions.filter((s) => s.id !== session.id),
                        }
                      : updateSession(current, session.id, { endedAt: Date.now() })
                  );
                  show("version", pinned.id);
                }}
                onRevise={draft ? undefined : () => begin(forkVersion(pinned))}
              />
            ) : (
              <div className="grid min-w-0 items-start gap-stack-xl @3xl:grid-cols-3">
                <div className="min-w-0 space-y-stack-lg @3xl:col-span-2">
                  {view === "draft" && undo && draft && (
                    <div className={actions}>
                      <p className={muted}>Preview applied to the draft.</p>
                      <Action onClick={() => edit(undo)}>Undo replacement</Action>
                    </div>
                  )}
                  {view === "draft" && draft ? (
                    <ArtifactEditor
                      draft={draft}
                      versions={versions}
                      onChange={edit}
                      onKeep={() => {
                        setUndo(undefined);
                        update((current) => keepDraft(current));
                        show("version");
                      }}
                      onDiscard={() => {
                        setUndo(undefined);
                        update(discardDraft);
                        show(startingView(discardDraft(doc)));
                      }}
                    />
                  ) : view === "history" ? (
                    <Timeline doc={doc} onView={(id) => show("version", id)} />
                  ) : view === "version" && selected ? (
                    <>
                      <h2 className={heading}>
                        Version {versions.indexOf(selected) + 1} · {titleOf(selected.artifact)}
                      </h2>
                      {selected.change && <p className={muted}>{selected.change}</p>}
                      <div className={actions}>
                        {selected.artifact.kind === "recipe" && !session && (
                          <Action
                            variant="default"
                            onClick={() => {
                              update((current) => startSession(current, selected.id));
                              show("cook");
                            }}
                          >
                            <ChefHat aria-hidden />
                            Cook this version
                          </Action>
                        )}
                        {selected.artifact.kind === "study" && !draft && (
                          <Action variant="default" onClick={() => playWith(selected)}>
                            Play with color
                          </Action>
                        )}
                        {!draft && (
                          <Action onClick={() => begin(forkVersion(selected))}>
                            <Pencil aria-hidden />
                            Edit a copy
                          </Action>
                        )}
                      </div>
                      {draft && (
                        <p className={muted}>
                          Keep or discard the open draft before editing another version.
                        </p>
                      )}
                      {session && pinned !== selected && (
                        <p className={muted}>
                          You’re still cooking version {versions.indexOf(pinned!) + 1}. Finish or
                          discard that cook to start another.
                        </p>
                      )}
                      {lastCook?.notes && (
                        <div className={panel}>
                          <h3 className="font-medium">Last cook · {date(lastCook.startedAt)}</h3>
                          <p className="whitespace-pre-wrap wrap-anywhere">{lastCook.notes}</p>
                        </div>
                      )}
                      <ArtifactPreview artifact={selected.artifact} />
                      <Questions draft={selected} />
                    </>
                  ) : (
                    <Start
                      onNote={() => begin(makeDraft(blankArtifact("note")))}
                      onRecipe={() => begin(makeDraft(blankArtifact("recipe")))}
                      onPlay={() => playWith()}
                    />
                  )}
                </div>
                <aside className="min-w-0 space-y-stack-lg">
                  <Note
                    label="For this page only"
                    placeholder="What matters to you here?"
                    value={doc.direction}
                    onChange={(e) =>
                      update((current) => ({ ...current, direction: e.target.value }))
                    }
                  />
                  <Sources
                    sources={sources}
                    value={view === "draft" ? draft : view === "version" ? selected : undefined}
                    onDraft={view === "draft" ? edit : undefined}
                    onAdd={onAddSources}
                    onRemove={(id) => {
                      setUndo(undefined);
                      update((current) => removeClip(current, id));
                    }}
                  />
                </aside>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
