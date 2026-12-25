import type { Member, Recipient, Scene, Choice } from "../_lib/scenes";

import { AudioLines, Check, ChevronDown, CirclePause, Layers3 } from "lucide-react";

import { activity, team } from "../_lib/scenes";

import { StudyDialog, action, selection } from "./study-controls";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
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
    <OrganicAgentMark
      className={cn("size-10 rounded-xl", member.tone, className)}
      seed={member.id}
      state={activity(member, scene, choice).state}
    />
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
        const { label } = activity(member, scene, choice);
        const row = (
          <button
            key={member.id}
            type="button"
            aria-pressed={active}
            className={cn(
              action,
              "min-w-0 w-full justify-start gap-inline-md rounded-2xl p-inset-sm text-left",
              active && selection
            )}
            onClick={() => onSelect(member.id)}
          >
            <Mark member={member} scene={scene} choice={choice} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{member.name}</span>
              <span className="block text-xs font-normal text-muted-foreground">{label}</span>
            </span>
            {active ? <Check className="mr-1 size-4" aria-hidden /> : null}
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

/** A rail when it fits. On a phone the same order becomes four persistent touch targets. */
export function Roster(props: TeamState) {
  return (
    <aside
      aria-label="Team"
      className="shrink-0 px-inset-sm pb-stack-sm lg:w-64 lg:overflow-auto lg:p-inset-lg"
    >
      <div className="hidden lg:block">
        <h2 className="mb-stack-lg px-inset-sm text-sm text-muted-foreground">Your team</h2>
        <TeamList {...props} />
      </div>
      <div className="grid grid-cols-4 gap-1 lg:hidden" role="group" aria-label="Recipients">
        {team.map((member) => {
          const active = member === props.selected;

          return (
            <button
              key={member.id}
              type="button"
              aria-pressed={active}
              aria-label={member.name}
              onClick={() => props.onSelect(member.id)}
              className={cn(
                action,
                "min-w-0 flex-col gap-1 rounded-2xl px-0 py-2 text-xs",
                active ? selection : "text-muted-foreground"
              )}
            >
              <Mark member={member} scene={props.scene} choice={props.choice} />
              <span className="max-w-full truncate">
                {member.id === "lead" ? "Lead" : member.name}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

export function RecipientHeader({
  voice,
  toggleVoice,
  ...props
}: TeamState & {
  voice: boolean;
  toggleVoice: () => void;
}) {
  const { selected, scene, choice } = props;
  const { label } = activity(selected, scene, choice);

  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-inline-sm py-stack-xs">
      <StudyDialog
        title="Message a teammate"
        description="Your draft stays in place when you switch."
        trigger={
          <button
            type="button"
            className={cn(action, "min-w-0 shrink gap-inline-md rounded-2xl p-inset-sm text-left")}
            aria-label={`Message ${selected.name}. Change recipient`}
          >
            <Mark member={selected} scene={scene} choice={choice} />
            <span className="min-w-0">
              <span className="flex items-center gap-1 font-medium">
                {selected.name}
                <ChevronDown className="size-3.5" aria-hidden />
              </span>
              <span className="block truncate text-xs text-muted-foreground">{label}</span>
            </span>
          </button>
        }
      >
        <TeamList {...props} inDialog />
      </StudyDialog>
      <div className="flex gap-inline-sm">
        <button
          type="button"
          aria-label="Voice demo"
          aria-pressed={voice}
          onClick={toggleVoice}
          className={cn(action, "size-11 px-0", voice && selection)}
          title="Voice demo"
        >
          {voice ? (
            <CirclePause className="size-5" aria-hidden />
          ) : (
            <AudioLines className="size-5" aria-hidden />
          )}
        </button>
        <StudyDialog
          title="Team activity"
          description="Choose a conversation to see its progress."
          trigger={
            <button
              type="button"
              aria-label="Team activity"
              className={cn(action, "px-3")}
              title="Team activity"
            >
              <Layers3 aria-hidden className="size-5" />
              <span className="hidden sm:inline">Team</span>
              {scene === "review" && !choice ? (
                <span className="text-xs font-medium text-accent-warm">1</span>
              ) : null}
            </button>
          }
        >
          <TeamList {...props} inDialog />
        </StudyDialog>
      </div>
    </div>
  );
}
