import type { Choice, Layout, Member, Scene } from "../_lib/scenes";

import { ArrowRight, ArrowUpRight, Check, Disc3, Waves, Bird } from "lucide-react";

import { activity, choices, sampleTask, team } from "../_lib/scenes";

import { action, selection } from "./study-controls";
import { Mark } from "./team";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

const title =
  "font-commissioner text-balance text-3xl font-light tracking-tight sm:text-4xl lg:text-5xl";

/** A static field recording motif. Only the shared Organic mark moves. */
function SoundField() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 480 144"
      className="pointer-events-none absolute w-full max-w-lg text-accent-warm"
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
  choose: (id: Choice | null) => void;
  advance: (scene: Scene) => void;
  sent?: string;
};

function Welcome({ selected, layout, advance }: ConversationProps) {
  const quiet = layout === "presence";
  const lead = selected.id === "lead";

  return (
    <div
      className={cn(
        "my-auto flex w-full flex-col py-stack-3xl",
        quiet ? "items-center text-center" : "items-start"
      )}
    >
      <div
        className={cn(
          "relative mb-stack-xl flex h-28 items-center sm:mb-stack-3xl sm:h-36",
          quiet && "w-full justify-center"
        )}
      >
        {quiet ? <SoundField /> : null}
        <Mark
          member={selected}
          scene="start"
          choice={null}
          className="size-24 rounded-3xl sm:size-28"
        />
      </div>
      <h2 className={title}>{quiet && lead ? "What’s on your mind?" : selected.name}</h2>
      <p className="mt-stack-md max-w-sm text-balance text-base text-muted-foreground sm:text-lg">
        {lead
          ? "Start a conversation. I’ll bring in the right people as we go."
          : selected.role + "."}
      </p>
      <button
        type="button"
        className={cn(action, glass({ border: "none" }), "mt-stack-2xl shadow-sm")}
        onClick={() => advance("working")}
      >
        <Disc3 className="size-4 text-accent-warm" aria-hidden />
        Try a field recording trip
        <ArrowRight className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function Decision({ choice, choose }: Pick<ConversationProps, "choice" | "choose">) {
  const picked = choices.find((item) => item.id === choice);

  return (
    <div className="space-y-stack-md" role="group" aria-label="Choose the opening recording">
      {picked ? (
        <>
          <p className="text-base leading-relaxed" role="status">
            {picked.note}
          </p>
          <button type="button" className={cn(action, selection)} onClick={() => choose(null)}>
            <Check aria-hidden className="size-4" />
            {picked.title} · Change
          </button>
        </>
      ) : (
        <div className="grid grid-cols-1 gap-inline-md sm:grid-cols-2">
          {choices.map(({ id, title, subject }) => {
            const Icon = id === "marsh" ? Bird : Waves;

            return (
              <button
                key={id}
                type="button"
                className={cn(
                  action,
                  glass({ opaque: true }),
                  "min-w-0 justify-start rounded-2xl p-inset-lg text-left"
                )}
                onClick={() => choose(id)}
              >
                <Icon className="size-5 text-accent-warm" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{title}</span>
                  <span className="block text-xs text-muted-foreground">{subject}</span>
                </span>
                <ArrowUpRight className="size-4" aria-hidden />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Conversation(props: ConversationProps) {
  const { scene, selected, choice, advance, sent } = props;
  const canChoose = selected.id === "lead" || selected.id === "write";

  if (scene === "start" && !sent) return <Welcome {...props} />;

  return (
    <div className="my-auto flex w-full flex-col gap-stack-xl py-stack-2xl">
      {scene !== "start" ? (
        <>
          <p
            className={cn(
              glass({ border: "none" }),
              "max-w-4/5 self-end rounded-2xl bg-muted/60 p-inset-lg text-base leading-relaxed"
            )}
          >
            {sampleTask}
          </p>
          <div className="flex items-center gap-inline-md">
            <Mark member={selected} scene={scene} choice={choice} />
            <div>
              <h2 className="font-medium">{selected.name}</h2>
              <p className="text-xs text-muted-foreground">
                {activity(selected, scene, choice).label}
              </p>
            </div>
          </div>
          <p className="max-w-prose leading-relaxed sm:text-lg">
            {scene === "working"
              ? selected.message
              : choice && canChoose
                ? "The opening is in the guide."
                : selected.result}
          </p>
          {scene === "working" ? (
            <button
              type="button"
              className={cn(action, selection, "self-start")}
              onClick={() => advance("review")}
            >
              Preview decision <ArrowRight className="size-4" aria-hidden />
            </button>
          ) : canChoose ? (
            <Decision {...props} />
          ) : null}
        </>
      ) : null}
      {sent ? (
        <>
          <p className="max-w-4/5 self-end rounded-2xl bg-muted/60 p-inset-lg wrap-anywhere">
            {sent}
          </p>
          <p role="status" className="text-sm text-muted-foreground">
            Local preview for {selected.name}. Nothing was sent.
          </p>
        </>
      ) : null}
    </div>
  );
}

export function Briefing(props: ConversationProps & { open: (member: Member) => void }) {
  const { scene, choice, advance, open } = props;
  const start = scene === "start";
  const working = scene === "working";
  const prompt = start
    ? "A quiet morning."
    : working
      ? "Three in progress."
      : choice
        ? "Your guide is ready."
        : "One choice left.";

  return (
    <section
      aria-label="Team briefing"
      className="my-auto grid w-full gap-stack-3xl py-stack-2xl lg:grid-cols-2 lg:items-start lg:gap-stack-5xl"
    >
      <div className="space-y-stack-xl">
        <p className="flex items-center gap-inline-sm text-sm font-medium text-accent-warm">
          <Disc3 className="size-4" aria-hidden />
          {start ? "New session" : "Field guide · Oregon coast"}
        </p>
        <h2 className={title}>{prompt}</h2>
        {start ? (
          <>
            <p className="max-w-sm text-lg text-muted-foreground">
              No work in progress. Start with a message or explore a sample project.
            </p>
            <button
              type="button"
              className={cn(action, selection)}
              onClick={() => advance("working")}
            >
              Try a field recording trip <ArrowRight className="size-4" aria-hidden />
            </button>
          </>
        ) : working ? (
          <>
            <p className="max-w-sm text-lg text-muted-foreground">
              Your team is planning a two-day recording trip on foot.
            </p>
            <button
              type="button"
              className={cn(action, selection)}
              onClick={() => advance("review")}
            >
              Preview decision <ArrowRight className="size-4" aria-hidden />
            </button>
          </>
        ) : (
          <>
            {!choice ? (
              <p className="max-w-sm text-lg">Which sound should open the field guide?</p>
            ) : null}
            <Decision {...props} />
          </>
        )}
      </div>
      <div className="min-w-0 space-y-stack-sm">
        <h3 className="px-inset-md text-sm text-muted-foreground">
          {start ? "Available agents" : "Work by agent"}
        </h3>
        {team.slice(1).map((member) => {
          const { label, state } = activity(member, scene, choice);

          return (
            <button
              key={member.id}
              type="button"
              className={cn(
                action,
                "w-full justify-start gap-inline-md rounded-2xl py-inset-md text-left"
              )}
              onClick={() => open(member)}
            >
              <Mark member={member} scene={scene} choice={choice} />
              <span className="min-w-0 flex-1">
                <span className="block text-base">{label}</span>
                <span className="block text-xs text-muted-foreground">{member.name}</span>
              </span>
              {state === "complete" ? (
                <Check className="size-4" aria-hidden />
              ) : (
                <ArrowUpRight className="size-4" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
