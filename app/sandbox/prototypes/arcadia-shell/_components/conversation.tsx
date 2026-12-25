import type { Choice, Layout, Member, Recipient, Scene } from "../_lib/scenes";

import { ArrowRight, Bird, Check, ChevronDown, Disc3, Waves } from "lucide-react";

import { activity, choices, needsYou, sampleTask, team } from "../_lib/scenes";

import { action, selection } from "./study-controls";
import { Mark, TeamPulse } from "./team";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

const title =
  "font-commissioner text-balance text-3xl font-light tracking-tight sm:text-4xl lg:text-5xl";
const bubble =
  "max-w-4/5 self-end rounded-2xl bg-muted/60 p-inset-lg leading-relaxed wrap-anywhere";

/** A static field recording motif. Only the shared Organic mark moves. */
function SoundField() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 480 144"
      className="pointer-events-none absolute w-full max-w-lg overflow-visible text-accent-warm"
    >
      {Array.from({ length: 15 }, (_, row) => {
        const y = 30 + row * 6;
        const sign = row % 2 === 0 ? 1 : -1;

        return (
          <path
            key={row}
            d={`M 0 72 C 74 ${72 + sign * row} 118 ${136 - y} 160 ${y} S 224 68 240 72 S 278 ${160 - y} 320 ${y} S 406 ${72 + sign * row} 480 72`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="0.1 6"
            strokeLinecap="round"
            opacity={0.16 + (row % 5) * 0.05}
          />
        );
      })}
    </svg>
  );
}

export type ConversationProps = {
  scene: Scene;
  layout: Layout;
  selected: Member;
  choice: Choice | null;
  choose: (id: Choice) => void;
  begin: () => void;
  review: () => void;
  onSelect: (id: Recipient) => void;
  sent?: string;
};

function Starter({ begin, className }: Pick<ConversationProps, "begin"> & { className?: string }) {
  return (
    <button type="button" className={cn(action, selection, className)} onClick={begin}>
      <Disc3 className="size-4 text-accent-warm" aria-hidden />
      Try a field recording trip
      <ArrowRight className="size-4" aria-hidden />
    </button>
  );
}

/** Stands in for the team finishing, so the sample never stops without a next step on screen. */
function PreviewDecision({ review }: Pick<ConversationProps, "review">) {
  return (
    <button
      type="button"
      className={cn(action, selection, "self-start justify-self-start")}
      onClick={review}
    >
      Preview decision <ArrowRight className="size-4" aria-hidden />
    </button>
  );
}

function Welcome({ selected, layout, begin }: ConversationProps) {
  const quiet = layout === "presence";
  const lead = selected.id === "lead";

  return (
    <div
      className={cn(
        "flex w-full flex-col pb-stack-lg",
        quiet ? "my-auto items-center pt-stack-4xl text-center" : "my-auto items-start lg:mt-0"
      )}
    >
      <div
        className={cn(
          "relative mb-stack-2xl flex items-center",
          quiet && "h-28 w-full justify-center sm:h-36"
        )}
      >
        {quiet ? <SoundField /> : null}
        <Mark
          member={selected}
          scene="start"
          choice={null}
          className={quiet ? "size-24 rounded-3xl sm:size-28" : "size-20 rounded-3xl"}
        />
      </div>
      <h2 className={title}>{quiet && lead ? "What’s on your mind?" : selected.name}</h2>
      <p className="mt-stack-md max-w-sm text-balance text-base text-muted-foreground sm:text-lg">
        {lead
          ? "Start a conversation. I’ll bring in the right people as we go."
          : selected.role + "."}
      </p>
      {lead ? <Starter begin={begin} className="mt-stack-2xl" /> : null}
    </div>
  );
}

/** The question and both options hold still after a choice, so changing your mind is one tap. */
export function Decision({ choice, choose }: Pick<ConversationProps, "choice" | "choose">) {
  const picked = choices.find((item) => item.id === choice);

  return (
    <div className="grid gap-stack-md">
      <div
        role="group"
        aria-label="Choose the opening recording"
        className="grid grid-cols-1 gap-stack-sm sm:grid-cols-2"
      >
        {choices.map(({ id, title, subject }) => {
          const Icon = id === "marsh" ? Bird : Waves;
          const active = id === choice;

          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              className={cn(
                action,
                glass({ border: "none", opaque: true }),
                "min-w-0 justify-start gap-inline-md rounded-2xl bg-muted/60 p-inset-lg text-left",
                active && selection
              )}
              onClick={() => choose(id)}
            >
              <Icon className="size-5 text-accent-warm" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{title}</span>
                <span className="block text-xs font-normal text-muted-foreground">{subject}</span>
              </span>
              {active ? <Check className="size-4" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {picked?.note}
      </p>
    </div>
  );
}

function Sent({ text, name }: { text: string; name: string }) {
  return (
    <>
      <p className={bubble}>{text}</p>
      <p data-reveal role="status" className="scroll-mb-stack-2xl text-sm text-muted-foreground">
        Local preview for {name}. Nothing was sent.
      </p>
    </>
  );
}

/** One reply. Presence brings the team into it; Roster keeps each person to their own thread. */
function Reply(props: ConversationProps) {
  const { scene, layout, selected, choice, onSelect } = props;
  const lead = selected.id === "lead";
  const working = scene === "working";
  const asks = selected.id === "write" || (lead && layout === "presence");
  const refers = lead && layout === "roster" && !working;

  return (
    <>
      {lead ? (
        <p className={bubble}>{sampleTask}</p>
      ) : (
        <p className="max-w-4/5 text-sm leading-relaxed text-muted-foreground">
          <span className="block font-medium text-foreground">From Orchestrator</span>
          {selected.handoff}
        </p>
      )}
      {layout === "roster" ? (
        <div className="flex items-center gap-inline-md">
          <Mark member={selected} scene={scene} choice={choice} />
          <div>
            <h2 className="font-medium">{selected.name}</h2>
            <p className="text-xs text-muted-foreground">
              {activity(selected, scene, choice).label}
            </p>
          </div>
        </div>
      ) : null}
      <p className="max-w-prose leading-relaxed sm:text-lg">
        {working
          ? selected.message
          : refers
            ? choice
              ? "Your opening is in, and the field guide is ready."
              : "The route and recording notes are ready. Writer needs one choice from you."
            : selected.result}
      </p>
      {refers && !choice ? (
        <button
          type="button"
          className={cn(action, selection, "self-start")}
          onClick={() => onSelect("write")}
        >
          Go to Writer <ArrowRight className="size-4" aria-hidden />
        </button>
      ) : null}
      {asks && !working ? <Decision {...props} /> : null}
      {lead && layout === "presence" ? <TeamPulse scene={scene} choice={choice} /> : null}
      {working ? <PreviewDecision {...props} /> : null}
    </>
  );
}

export function Conversation(props: ConversationProps) {
  const { scene, layout, selected, sent } = props;

  if (scene === "start" && !sent) return <Welcome {...props} />;

  // By the composer on a phone, in reach of the thumb. Under the controls on a wide screen.
  return (
    <div
      className={cn(
        "mt-auto flex w-full flex-col gap-stack-xl pb-stack-xl pt-stack-5xl lg:mt-0",
        layout === "roster" && "lg:pt-stack-sm"
      )}
    >
      {scene !== "start" ? <Reply {...props} /> : null}
      {sent ? <Sent text={sent} name={selected.name} /> : null}
    </div>
  );
}

const headlines = {
  start: "Nothing needs you.",
  working: "Nothing needs you yet.",
  review: "One choice left.",
} satisfies Record<Scene, string>;

/** No thread: the decision, then the findings behind it. An open finding is who hears you next. */
export function Briefing(props: ConversationProps) {
  const { scene, selected, choice, begin, onSelect, sent } = props;
  const start = scene === "start";

  return (
    <section
      aria-label="Team briefing"
      className="grid w-full gap-stack-3xl pb-stack-2xl pt-stack-lg lg:grid-cols-2 lg:items-start lg:gap-stack-5xl lg:pt-stack-5xl"
    >
      <div className="grid gap-stack-lg">
        <p className="flex items-center gap-inline-sm text-sm font-medium text-accent-warm">
          <Disc3 className="size-4" aria-hidden />
          {start ? "New session" : "Field guide · Oregon coast"}
        </p>
        <h2 className={title}>{choice ? "Your guide is ready." : headlines[scene]}</h2>
        {start ? (
          <>
            <p className="max-w-sm text-base text-muted-foreground sm:text-lg">
              Decisions and findings gather here once your team has work.
            </p>
            <Starter begin={begin} className="justify-self-start" />
          </>
        ) : scene === "working" ? (
          <>
            <p className="max-w-sm text-base text-muted-foreground sm:text-lg">
              Three people are planning your two-day trip. Writer will ask about the opening sound.
            </p>
            <PreviewDecision {...props} />
          </>
        ) : (
          <>
            <p className="max-w-sm text-base sm:text-lg">
              Which sound should open the field guide?
            </p>
            <Decision {...props} />
          </>
        )}
        {sent && selected.id === "lead" ? (
          <div className="flex flex-col gap-stack-md">
            <Sent text={sent} name={selected.name} />
          </div>
        ) : null}
      </div>
      <div className="min-w-0">
        <h3 className="mb-stack-sm text-sm text-muted-foreground">
          {start ? "Your team" : scene === "working" ? "In progress" : "What they found"}
        </h3>
        <div className="-mx-inset-md grid gap-stack-sm">
          {team.slice(1).map((member) => {
            const open = member === selected;

            return (
              <div
                key={member.id}
                data-reveal={open || undefined}
                className={cn("scroll-mb-stack-2xl rounded-2xl", open && "bg-muted/60")}
              >
                <button
                  type="button"
                  aria-expanded={open}
                  className={cn(
                    action,
                    "w-full justify-start gap-inline-md rounded-2xl px-inset-md py-inset-sm text-left"
                  )}
                  onClick={() => onSelect(open ? "lead" : member.id)}
                >
                  <Mark member={member} scene={scene} choice={choice} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base">{activity(member, scene, choice).label}</span>
                    <span className="block text-xs text-muted-foreground">{member.name}</span>
                  </span>
                  {needsYou(member, scene, choice) ? (
                    <span className="text-xs text-accent-warm">Needs you</span>
                  ) : null}
                  <ChevronDown
                    className={cn("size-4 text-muted-foreground", open && "rotate-180")}
                    aria-hidden
                  />
                </button>
                {open ? (
                  <div className="flex flex-col gap-stack-md px-inset-md pb-inset-lg pt-stack-xs">
                    <p className="leading-relaxed">
                      {start
                        ? "Ready when you are."
                        : scene === "working"
                          ? member.message
                          : choice && member.id === "write"
                            ? "The opening is in the guide."
                            : member.result}
                    </p>
                    {sent ? (
                      <Sent text={sent} name={member.name} />
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Your next message goes to {member.name}.
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
