import type { LessonUnavailableReason } from "./lesson-pacing";

import { COMPOSER_LESSON_IDS, type ComposerLessonId, type ComposerLessonSurface } from "./lessons";

/**
 * Lets something outside a composer (Guide → Composer, Aion's lesson card) start a lesson in it.
 * Each CoreInput that runs lessons registers a host while mounted; the most recent one that can
 * show the lesson wins, which is the composer the person is looking at.
 */

/**
 * An asked-for lesson waits this long for what is in the way to close (the Guide that asked for
 * it, closing) before it gives up.
 */
export const LESSON_PULL_WAIT_MS = 3000;

/** Where an asked-for lesson came from. Pushed lessons never go through here. */
export type LessonPullSource = "guide" | "aion" | "run";

export type LessonStartResult = { ok: true } | { ok: false; reason: LessonUnavailableReason };

export type LessonHost = {
  surface: ComposerLessonSurface;
  /** Why this composer can't show the lesson now, or null when it can. */
  supports: (id: ComposerLessonId) => LessonUnavailableReason | null;
  start: (id: ComposerLessonId, source: LessonPullSource) => LessonStartResult;
  /** Runs these lessons in order, each starting once the one before is done. */
  startRun: (ids: readonly ComposerLessonId[]) => LessonStartResult;
};

type Listener = () => void;

const hosts: LessonHost[] = [];
const listeners = new Set<Listener>();
let version = 0;

function publish() {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** Registers a composer; returns the cleanup. */
export function registerLessonHost(host: LessonHost): () => void {
  hosts.push(host);
  publish();

  return () => {
    const index = hosts.indexOf(host);

    if (index >= 0) hosts.splice(index, 1);
    publish();
  };
}

/** The host that would run the lesson, newest first, and why not when none can. */
function pick(
  id: ComposerLessonId
): { host: LessonHost; reason: null } | { host: null; reason: LessonUnavailableReason } {
  let reason: LessonUnavailableReason | null = null;

  for (let index = hosts.length - 1; index >= 0; index -= 1) {
    const host = hosts[index]!;
    const block = host.supports(id);

    if (!block) return { host, reason: null };
    reason ??= block;
  }

  return { host: null, reason: reason ?? "no-composer" };
}

/** Why the lesson can't be shown here right now, or null when it can. */
export function lessonAvailability(id: ComposerLessonId): LessonUnavailableReason | null {
  return pick(id).reason;
}

export function startLesson(id: ComposerLessonId, source: LessonPullSource): LessonStartResult {
  const choice = pick(id);

  return choice.host ? choice.host.start(id, source) : { ok: false, reason: choice.reason };
}

/**
 * A guided run: every lesson this composer can teach right now, one after another, each
 * advancing when the person does it. Lessons that can't run here (another surface, no reply yet)
 * are left out rather than stalling the run. Asked for, so it never spends the push budget.
 */
export function startLessonRun(
  ids: readonly ComposerLessonId[] = COMPOSER_LESSON_IDS
): LessonStartResult {
  let reason: LessonUnavailableReason | null = null;

  for (let index = hosts.length - 1; index >= 0; index -= 1) {
    const host = hosts[index]!;
    const runnable = ids.filter((id) => {
      const block = host.supports(id);

      reason ??= block;

      return block == null;
    });

    if (runnable.length > 0) return host.startRun(runnable);
  }

  return { ok: false, reason: reason ?? "no-composer" };
}

export function subscribeLessonHosts(listener: Listener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Changes whenever a host registers or leaves; a `useSyncExternalStore` snapshot. */
export function getLessonHostsVersion(): number {
  return version;
}

/** What to tell someone who asked for a lesson that can't run here. */
export function lessonUnavailableCopy(
  reason: LessonUnavailableReason,
  id: ComposerLessonId
): string {
  switch (reason) {
    case "no-composer":
      return "Open a chat to try this one.";
    case "surface":
      return "This one is for Arcadia. Open Arcadia to try it.";
    case "keyboard":
      return "On this device, tap Send. Return always adds a line.";
    case "enter-sends":
      return "Enter sends here. Choose another send key in Settings → Chats.";
    case "no-reply":
      return id === "btw"
        ? "/btw asks about this thread, so it needs a reply first."
        : "Try this once the thread has a reply.";
    case "busy":
      return "Try again once the reply finishes.";
    case "voice":
      return "Try this once the voice session ends.";
    case "blocked":
      return "Close what’s open first, then try again.";
  }
}

/** Test helper. */
export function resetLessonHostsForTests(): void {
  hosts.splice(0, hosts.length);
  publish();
}
