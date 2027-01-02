import type { Choice, Member, Recipient, Scene } from "../_lib/scenes";

import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";

import { activity, needsYou, team, teamSummary } from "../_lib/scenes";

import { StudyDialog, action, floating, selection } from "./study-controls";

import { OrganicAgent } from "@/components/agents/organic-agent";
import { DialogClose } from "@/components/third-party/ui/dialog";
import { cn } from "@/lib/utils";

export type TeamState = {
  selected: Member;
  scene: Scene;
  choice: Choice | null;
  onSelect: (id: Recipient) => void;
};

export function Mark({
  member,
  scene,
  choice,
  className,
}: Pick<TeamState, "scene" | "choice"> & {
  member: Member;
  className?: string;
}) {
  return (
    <OrganicAgent
      material="hero"
      className={cn("size-10 rounded-xl", member.tone, className)}
      seed={member.id}
      state={activity(member, scene, choice).state}
    />
  );
}

/** The one open question, marked the same way wherever its owner appears. */
function NeedsYou({ className }: { className?: string }) {
  return (
    <span className={cn("shrink-0", className)}>
      <span aria-hidden className="block size-2 rounded-full bg-accent-warm" />
      <span className="sr-only">Needs you</span>
    </span>
  );
}

export function TeamList({
  selected,
  scene,
  choice,
  onSelect,
  inDialog = false,
}: TeamState & { inDialog?: boolean }) {
  return (
    <div role="group" aria-label="Recipients" className="grid min-w-0 gap-stack-sm">
      {team.map((member) => {
        const active = member === selected;
        const { label, state } = activity(member, scene, choice);
        const row = (
          <button
            key={member.id}
            type="button"
            aria-pressed={active}
            className={cn(
              action,
              "w-full min-w-0 justify-start gap-inline-md rounded-2xl p-inset-sm pr-inset-md text-left",
              active && selection
            )}
            onClick={() => onSelect(member.id)}
          >
            <Mark member={member} scene={scene} choice={choice} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{member.name}</span>
              <span className="block text-xs font-normal text-muted-foreground">{label}</span>
            </span>
            {needsYou(member, scene, choice) ? (
              <NeedsYou />
            ) : state === "complete" ? (
              <Check className="size-4 text-muted-foreground" aria-hidden />
            ) : null}
          </button>
        );

        return inDialog ? (
          <DialogClose key={member.id} asChild>
            {row}
          </DialogClose>
        ) : (
          row
        );
      })}
    </div>
  );
}

/** Roster on a wide screen: everyone and what they are doing, beside the open thread. */
export function RosterRail(props: TeamState) {
  return (
    <aside aria-label="Team" className="hidden w-64 shrink-0 overflow-y-auto p-inset-sm lg:block">
      <h2 className="mb-stack-md px-inset-sm text-sm text-muted-foreground">Your team</h2>
      <TeamList {...props} />
    </aside>
  );
}

/** Roster on a phone or tablet: the same order, within thumb reach and attached to the draft. */
export function RosterStrip(props: TeamState) {
  return (
    <div
      role="group"
      aria-label="Recipients"
      className="mx-auto grid w-full max-w-3xl shrink-0 grid-cols-4 gap-inline-sm pt-stack-sm lg:hidden"
    >
      {team.map((member) => {
        const active = member === props.selected;

        return (
          <button
            key={member.id}
            type="button"
            aria-pressed={active}
            onClick={() => props.onSelect(member.id)}
            className={cn(
              action,
              "min-w-0 flex-col gap-stack-xs rounded-2xl px-0 py-inset-sm text-xs sm:flex-row sm:gap-inline-sm sm:text-sm",
              active ? selection : "text-muted-foreground"
            )}
          >
            <span className="relative">
              <Mark
                member={member}
                scene={props.scene}
                choice={props.choice}
                className="size-8 rounded-lg"
              />
              {needsYou(member, props.scene, props.choice) ? (
                <NeedsYou className="absolute -right-1 -top-1" />
              ) : null}
            </span>
            <span aria-hidden>{member.short}</span>
            <span className="sr-only">{member.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Presence's only chrome: who hears you. It floats, so the conversation starts at the top. */
export function RecipientCapsule(props: TeamState) {
  const { selected, scene, choice } = props;

  return (
    <StudyDialog
      title="Who should hear this?"
      description="Your draft stays in place when you switch."
      trigger={
        <button
          type="button"
          className={cn(
            action,
            floating,
            "min-w-0 gap-inline-sm rounded-2xl py-0 pl-inset-sm pr-inset-md text-left"
          )}
          aria-label={`Message ${selected.name}. Change recipient`}
        >
          <Mark member={selected} scene={scene} choice={choice} className="size-8 rounded-lg" />
          <span className="font-medium">{selected.name}</span>
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
        </button>
      }
    >
      <TeamList {...props} inDialog />
    </StudyDialog>
  );
}

/** The team's work inside the reply: one line first, a line each when asked. */
export function TeamPulse({ scene, choice }: Pick<TeamState, "scene" | "choice">) {
  const [open, setOpen] = useState(false);
  const members = team.slice(1);

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className={cn(action, "-ml-inset-sm gap-inline-sm rounded-2xl px-inset-sm")}
        onClick={() => setOpen(!open)}
      >
        {open
          ? null
          : members.map((member) => (
              <Mark
                key={member.id}
                member={member}
                scene={scene}
                choice={choice}
                className="size-8 rounded-lg"
              />
            ))}
        <span className="text-muted-foreground">{teamSummary(scene, choice)}</span>
        <ChevronDown
          className={cn("size-4 text-muted-foreground", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open ? (
        <ul className="mt-stack-sm grid gap-stack-md">
          {members.map((member) => (
            <li key={member.id} className="flex items-center gap-inline-md">
              <Mark member={member} scene={scene} choice={choice} className="size-8 rounded-lg" />
              <span className="min-w-0 text-sm">
                {activity(member, scene, choice).label}
                <span className="block text-xs text-muted-foreground">{member.name}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
