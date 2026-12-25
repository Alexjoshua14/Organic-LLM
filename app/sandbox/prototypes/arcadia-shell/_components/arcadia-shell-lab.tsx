"use client";

import type { Layout, Scene, Recipient, Choice } from "../_lib/scenes";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

import { activity, team } from "../_lib/scenes";

import { Conversation, Briefing } from "./conversation";
import { LabComposer } from "./lab-composer";
import { action, StudyControls } from "./study-controls";
import { RecipientHeader, Roster } from "./team";

import Page from "@/components/layout/page";
import { cn } from "@/lib/utils";

type Study = { layout: Layout; scene: Scene };

export function ArcadiaShellLab({ initial }: { initial: Study }) {
  const [{ layout, scene }, setStudy] = useState(initial);
  const [target, setTarget] = useState<Recipient>("lead");
  const [inThread, setInThread] = useState(false);
  const [choice, choose] = useState<Choice | null>(null);
  const [voice, setVoice] = useState(false);
  const [sent, setSent] = useState<Partial<Record<Recipient, string>>>({});
  const [resetId, setResetId] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const selected = team.find((member) => member.id === target) ?? team[0];
  const briefing = layout === "briefing" && !inThread;

  const show = (next: Study) => {
    setStudy(next);
    const url = new URL(window.location.href);

    url.searchParams.set("layout", next.layout);
    url.searchParams.set("scene", next.scene);
    window.history.replaceState(null, "", url);
    scroll.current?.scrollTo({ top: 0 });
  };
  const changeScene = (next: Scene) => {
    show({ layout, scene: next });
    setInThread(false);
    setVoice(false);
    setSent({});
    choose(null);
  };
  const changeLayout = (next: Layout) => {
    show({ layout: next, scene });
    setInThread(false);
  };
  const onSelect = (id: Recipient) => {
    setTarget(id);
    setInThread(true);
    setVoice(false);
    scroll.current?.scrollTo({ top: 0 });
  };
  const toggleVoice = () => setVoice((value) => !value);
  const participants = { selected, scene, choice, onSelect };
  const conversation = {
    scene,
    layout,
    selected,
    choice,
    choose,
    advance: changeScene,
    sent: sent[target],
  };

  return (
    <Page
      chrome="full-bleed"
      className="app-header-safe-top items-stretch justify-start gap-0 overflow-hidden"
    >
      <div className="pt-16">
        <h1 className="sr-only">Arcadia shell prototypes</h1>
        <StudyControls
          layout={layout}
          scene={scene}
          changeLayout={changeLayout}
          changeScene={changeScene}
          reset={() => {
            changeScene("start");
            setTarget("lead");
            setResetId((value) => value + 1);
          }}
        />
      </div>
      <div
        data-arcadia-study={layout}
        data-scene={scene}
        className={cn(
          "scroll-area-safe-bottom mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-inset-lg sm:px-inset-xl lg:pt-stack-xl",
          layout === "roster" && "lg:flex-row lg:gap-8"
        )}
      >
        {layout === "roster" ? <Roster {...participants} /> : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className={cn("mx-auto w-full shrink-0", !briefing && "max-w-3xl")}>
            {layout === "presence" ? (
              <RecipientHeader {...participants} voice={voice} toggleVoice={toggleVoice} />
            ) : layout === "briefing" ? (
              <button
                type="button"
                className={cn(action, "px-1")}
                onClick={() => setInThread(!inThread)}
              >
                {inThread ? <ArrowLeft className="size-4" aria-hidden /> : null}
                {inThread ? "Briefing" : "Chat with " + selected.name}
                {!inThread ? <ArrowRight className="size-4" aria-hidden /> : null}
              </button>
            ) : null}
          </div>
          <div
            ref={scroll}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-inset-sm"
            role="region"
            aria-label={briefing ? "Briefing" : "Conversation with " + selected.name}
          >
            <div className={cn("mx-auto flex w-full flex-1 flex-col", !briefing && "max-w-2xl")}>
              {briefing ? (
                <Briefing {...conversation} open={(member) => onSelect(member.id)} />
              ) : (
                <Conversation {...conversation} />
              )}
            </div>
          </div>
          <p className="sr-only" role="status">
            {selected.name} · {activity(selected, scene, choice).label}
          </p>
          <LabComposer
            key={resetId}
            recipient={selected}
            voice={voice}
            toggleVoice={toggleVoice}
            onSend={(text) => {
              setSent((current) => ({ ...current, [target]: text }));
              setInThread(true);
              requestAnimationFrame(() => {
                const node = scroll.current;

                if (node) node.scrollTop = node.scrollHeight;
              });
            }}
          />
        </div>
      </div>
    </Page>
  );
}
