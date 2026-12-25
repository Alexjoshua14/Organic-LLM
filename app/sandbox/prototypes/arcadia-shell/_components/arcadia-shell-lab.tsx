"use client";

import type { Layout, Scene, Recipient, Choice } from "../_lib/scenes";

import { useRef, useState } from "react";

import { activity, team } from "../_lib/scenes";

import { Conversation, Briefing } from "./conversation";
import { LabComposer } from "./lab-composer";
import { StudyControls } from "./study-controls";
import { RecipientCapsule, RosterRail, RosterStrip } from "./team";

import Page from "@/components/layout/page";
import { cn } from "@/lib/utils";

type Study = { layout: Layout; scene: Scene };

export function ArcadiaShellLab({ initial }: { initial: Study }) {
  const [{ layout, scene }, setStudy] = useState(initial);
  const [target, setTarget] = useState<Recipient>("lead");
  const [choice, choose] = useState<Choice | null>(null);
  const [voice, setVoice] = useState(false);
  const [sent, setSent] = useState<Partial<Record<Recipient, string>>>({});
  const [resetId, setResetId] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const selected = team.find((member) => member.id === target) ?? team[0];
  const briefing = layout === "briefing";

  // A thread scrolls in reverse, so 0 is its newest words and it stays there as the composer
  // grows. A briefing scrolls normally, so 0 is the decision.
  const home = () => requestAnimationFrame(() => scroll.current?.scrollTo({ top: 0 }));
  // A briefing has no newest end, so bring what was just opened or sent into view.
  const reveal = () =>
    requestAnimationFrame(() =>
      [...(scroll.current?.querySelectorAll("[data-reveal]") ?? [])]
        .at(-1)
        ?.scrollIntoView({ block: "nearest" })
    );

  const show = (next: Study) => {
    setStudy(next);
    const url = new URL(window.location.href);

    url.searchParams.set("layout", next.layout);
    url.searchParams.set("scene", next.scene);
    window.history.replaceState(null, "", url);
    home();
  };
  const changeScene = (next: Scene) => {
    show({ layout, scene: next });
    setVoice(false);
    setSent({});
    choose(null);
  };
  const onSelect = (id: Recipient) => {
    setTarget(id);
    setVoice(false);
    if (briefing) reveal();
    else home();
  };
  const toggleVoice = () => setVoice((value) => !value);
  const participants = { selected, scene, choice, onSelect };
  const conversation = {
    ...participants,
    layout,
    choose,
    begin: () => changeScene("working"),
    review: () => changeScene("review"),
    sent: sent[target],
  };

  return (
    <Page
      chrome="full-bleed"
      className="app-header-safe-top items-stretch justify-start gap-0 overflow-hidden"
    >
      <h1 className="sr-only">Arcadia shell prototypes</h1>
      {/* The app's floating header covers the first h-14. The prototype starts right below it. */}
      <div className="relative mt-14 flex min-h-0 flex-1 flex-col">
        <StudyControls
          layout={layout}
          scene={scene}
          changeLayout={(next) => show({ layout: next, scene })}
          changeScene={changeScene}
          reset={() => {
            changeScene("start");
            setTarget("lead");
            setResetId((value) => value + 1);
          }}
        />
        <div
          data-arcadia-study={layout}
          data-scene={scene}
          className="scroll-area-safe-bottom mx-auto flex min-h-0 w-full max-w-6xl flex-1 px-inset-lg sm:px-inset-xl lg:gap-inline-lg lg:pt-stack-lg"
        >
          {layout === "roster" ? <RosterRail {...participants} /> : null}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {layout === "presence" ? (
              <div className="pointer-events-none absolute inset-x-0 top-stack-xs z-20 mx-auto flex w-full max-w-2xl *:pointer-events-auto">
                <RecipientCapsule {...participants} />
              </div>
            ) : null}
            {/* Wider than the column by one inset, so an edge glow is never clipped. */}
            <div
              ref={scroll}
              className={cn(
                "-mx-inset-sm flex min-h-0 flex-1 overflow-y-auto overscroll-contain px-inset-lg",
                briefing ? "flex-col" : "flex-col-reverse"
              )}
              role="region"
              aria-label={briefing ? "Briefing" : "Conversation with " + selected.name}
            >
              <div
                className={cn(
                  "mx-auto flex w-full flex-1 flex-col",
                  briefing ? "max-w-2xl lg:max-w-none" : "max-w-2xl"
                )}
              >
                {briefing ? <Briefing {...conversation} /> : <Conversation {...conversation} />}
              </div>
            </div>
            {/* Text fades out before it meets the floating controls and the composer. */}
            {briefing || (scene === "start" && !sent[target]) ? null : (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 z-10 h-16 lg:hidden bg-linear-to-b from-background via-background/80 to-transparent"
              />
            )}
            <div
              aria-hidden
              className="pointer-events-none relative z-10 -mt-6 h-6 shrink-0 bg-linear-to-t from-background to-transparent"
            />
            <p className="sr-only" role="status">
              {selected.name} · {activity(selected, scene, choice).label}
            </p>
            {layout === "roster" ? <RosterStrip {...participants} /> : null}
            <LabComposer
              key={resetId}
              recipient={selected}
              voice={voice}
              toggleVoice={toggleVoice}
              onSend={(text) => {
                setSent((current) => ({ ...current, [target]: text }));
                if (briefing) reveal();
                else home();
              }}
            />
          </div>
        </div>
      </div>
    </Page>
  );
}
