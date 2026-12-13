# Background listening, mic mute and reload rejoin

**Status:** Accepted for owner review · 2026-12-13 · COA-891

## Problem

A reload rejoins an active call without a user gesture, and a rejoined call opens an unmuted
microphone. A muted user would be heard again without doing anything.

## Decision

- **Only a live, unmuted call rejoins on its own.** `lib/speak/mic-intent.ts` records this per
  call in local storage. A muted or background-listening call, a call this browser has no record
  of (including one running on another device) and unreadable storage all stay closed.
- **Any call that stays closed shows as paused.** "Resume live mic" rejoins it; End or a new call
  settles it, which frees the one session slot. Discovery alone never ends the server session,
  because another tab or device may still be on it.
- **Leaving the page ends a muted or background call**, so it does not stay billed while waiting
  for a page that will not rejoin it.
- **Mute belongs to the call.** Navigating away from `/speak` no longer lifts it.
- **Controls that open the live mic say so.** Returning from a muted background call keeps mute.

## Background listening

An explicit switch keeps the call open and spends voice minutes. A phrase taught to the device is
matched locally (`public/audio/speak-background.js`); only matched speech reaches the call. It does
not identify the speaker, so similar voices can trigger it.

Timings go through the existing anonymous performance path: nothing is queued without consent, and
each event is a fixed step or tool name plus milliseconds, with no audio or text. The database
change in [`perf_speak_background.sql`](../../migrations/perf_speak_background.sql) must be applied
before the server can store them.

## Trade-offs

- A reload of a muted call no longer reconnects by itself.
- If the page cannot report that it left, the server session stays open until the user resumes or
  ends it, or it reaches its normal limit.
