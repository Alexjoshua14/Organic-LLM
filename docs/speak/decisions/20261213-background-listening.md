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

## Media path

The user enables background listening on a connected, non-persona WebRTC call. The switch
immediately disables the microphone track, clears pending input and cancels unfinished output.
The sender detaches while the browser loads `public/audio/speak-background.js`. A 24 kHz mono
AudioWorklet reads microphone samples and writes to a MediaStream destination. The same
[WebRTC sender](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpSender/replaceTrack)
now carries the processor's output. Only after replacement succeeds does local capture resume.

The first short utterance teaches an in-memory acoustic template. The UI suggests “Hey Organic”.
There is no speech recognition during enrollment. The implementation compares the beginning of
each new sound against the example. It uses an adaptive energy threshold, log frequency bands,
time alignment and a pitch check. It emits silence during teaching, while waiting and for
rejected candidates. This is a noise and voice filter. Similar phrases, similar voices or a
recording can open it. It cannot establish a person's identity or separate overlapping speakers.

After a match, the processor replays the prefix and continues the turn in order, ending capture
after 640 ms of quiet or 30 s total. The buffer is bounded by the candidate length. Later audio
is ignored as the buffer drains. Everything audible during the open window, including other
people, can reach the provider. Accepted audio follows the usual Realtime VAD, tool, usage and
transcript paths. The speaker's playback blocks the local detector so the assistant cannot
teach or wake itself. This mode does not support talking over the reply.

## Observability

Apply [the voice aggregation migration](../../migrations/perf_speak_background.sql) after
[the anonymous timing tables](../../migrations/perf_metrics.sql). The authenticated, consent-checked
ingest route receives a separate batch of allow-listed voice phase names and durations. It uses
the existing anonymous fields, server-hour bucketing and retention. No audio, features,
transcripts, tool arguments, results or identifiers are added. Function names come from the
same closed list the tool endpoint validates. Unknown tool names collapse into one category.

`/admin/voice-performance` checks admin access before reading service-role aggregates. It displays
the current UTC hour or day and the preceding intervals for a total of 24 hours, 7 days or 30 days.
Each percentile is computed directly from its samples. p95 requires at least 20 samples. A missing
interval is a gap. Counts are events, and do not identify people or individual conversations.

The admin page also offers a local capture. It requires a signed-in session, consent to share performance metrics and an explicit start. A cached preference alone cannot start it.
It retains the last 64 operation timings for this browser tab, stops after two minutes and clears
on reset, reload, consent withdrawal, account switch or sign-out. The waterfall positions overlapping steps relative to capture start.
Acoustic durations measure samples, and their end is observed when the processor notifies the
browser. They include speech time. Playback delay begins at server speech end, so it excludes
local wake matching and buffered audio delay.
