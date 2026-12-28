/**
 * Media fakes for read-aloud lifecycle tests: a controllable `<audio>` element, a minimal
 * `MediaSource` / `SourceBuffer`, and a fetch whose NDJSON body the test releases by hand.
 *
 * JSDOM implements neither playback nor MediaSource. These fakes model only what `useTTS`
 * relies on: `play()` flips `paused` and fires `play`, `pause()` fires `pause`, a new `src` or
 * `load()` resets to paused without an event (the load algorithm), and the test
 * fires `ended` / `error` / `loadedmetadata` itself, the way a browser would.
 */

import { buildMockNDJSONStream } from "./mock-tts";

/** `clipPlays` counts `play()` on real audio, not on a `data:` unlock primer. */
type MediaState = { paused: boolean; playCalls: number; clipPlays: number; pauseCalls: number };

const mediaState = new WeakMap<HTMLMediaElement, MediaState>();

function stateOf(el: HTMLMediaElement): MediaState {
  let state = mediaState.get(el);

  if (!state) {
    state = { paused: true, playCalls: 0, clipPlays: 0, pauseCalls: 0 };
    mediaState.set(el, state);
  }

  return state;
}

let restoreMedia: (() => void) | null = null;
const refusals: string[] = [];

/** Makes the next `play()` reject, as Safari does for autoplay without a fresh gesture. */
export function rejectNextPlay(name = "NotAllowedError") {
  refusals.push(name);
}

/** Patches HTMLMediaElement so every `<audio>` (including ones React renders) is controllable. */
export function installFakeMediaElement() {
  if (restoreMedia) return;

  const proto = window.HTMLMediaElement.prototype;
  const original = {
    play: Object.getOwnPropertyDescriptor(proto, "play"),
    pause: Object.getOwnPropertyDescriptor(proto, "pause"),
    load: Object.getOwnPropertyDescriptor(proto, "load"),
    paused: Object.getOwnPropertyDescriptor(proto, "paused"),
    src: Object.getOwnPropertyDescriptor(proto, "src"),
  };
  // The media load algorithm: a new source leaves the element paused, with no `pause` event.
  const reset = (el: HTMLMediaElement) => {
    stateOf(el).paused = true;
  };

  Object.defineProperty(proto, "play", {
    configurable: true,
    value(this: HTMLMediaElement) {
      const state = stateOf(this);

      state.playCalls += 1;
      if (!this.src.startsWith("data:")) state.clipPlays += 1;
      if (refusals.length > 0) {
        // The browser refused to start (autoplay policy): stays paused, no play event.
        const error = new Error("play() was refused") as Error & { name: string };

        error.name = refusals.shift()!;

        return Promise.reject(error);
      }
      if (state.paused) {
        state.paused = false;
        this.dispatchEvent(new Event("play"));
      }

      return Promise.resolve();
    },
  });
  Object.defineProperty(proto, "pause", {
    configurable: true,
    value(this: HTMLMediaElement) {
      const state = stateOf(this);

      state.pauseCalls += 1;
      if (!state.paused) {
        state.paused = true;
        this.dispatchEvent(new Event("pause"));
      }
    },
  });
  Object.defineProperty(proto, "load", {
    configurable: true,
    value(this: HTMLMediaElement) {
      reset(this);
    },
  });
  Object.defineProperty(proto, "src", {
    configurable: true,
    get(this: HTMLMediaElement) {
      return original.src?.get?.call(this) ?? "";
    },
    set(this: HTMLMediaElement, value: string) {
      original.src?.set?.call(this, value);
      reset(this);
    },
  });
  Object.defineProperty(proto, "paused", {
    configurable: true,
    get(this: HTMLMediaElement) {
      return stateOf(this).paused;
    },
  });

  restoreMedia = () => {
    refusals.length = 0;
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
    }
    restoreMedia = null;
  };
}

export function uninstallFakeMediaElement() {
  restoreMedia?.();
}

export function mediaCalls(el: HTMLMediaElement) {
  const { playCalls, clipPlays, pauseCalls, paused } = stateOf(el);

  return { playCalls, clipPlays, pauseCalls, paused };
}

/** Playback reached the end, as a browser reports it: `pause`, then `ended`. */
export function finishPlayback(el: HTMLMediaElement) {
  const state = stateOf(el);

  if (!state.paused) {
    state.paused = true;
    el.dispatchEvent(new Event("pause"));
  }
  el.dispatchEvent(new Event("ended"));
}

// ---------------------------------------------------------------------------
// MediaSource
// ---------------------------------------------------------------------------

type Listener = { fn: () => void; once: boolean };

/** Minimal listener registry. Bun's EventTarget rejects JSDOM's Event, so these fakes own theirs. */
class FakeEmitter {
  private listeners = new Map<string, Listener[]>();

  addEventListener(
    type: string,
    fn: () => void,
    options?: { once?: boolean; signal?: AbortSignal }
  ) {
    if (options?.signal?.aborted) return;
    const list = this.listeners.get(type) ?? [];

    list.push({ fn, once: Boolean(options?.once) });
    this.listeners.set(type, list);
    options?.signal?.addEventListener("abort", () => this.removeEventListener(type, fn));
  }

  removeEventListener(type: string, fn: () => void) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((listener) => listener.fn !== fn)
    );
  }

  emit(type: string) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      if (listener.once) this.removeEventListener(type, listener.fn);
      listener.fn();
    }
  }
}

export class FakeSourceBuffer extends FakeEmitter {
  updating = false;
  appended = 0;
  buffered = {
    length: 0,
    start: () => 0,
    end: () => this.appended,
  };

  appendBuffer() {
    // Each appended chunk counts as one buffered second, enough to pass the hook's threshold.
    this.appended += 1;
    this.buffered.length = 1;
  }
}

export class FakeMediaSource extends FakeEmitter {
  static instances: FakeMediaSource[] = [];
  static isTypeSupported() {
    return true;
  }

  readyState: "closed" | "open" | "ended" = "closed";
  sourceBuffer: FakeSourceBuffer | null = null;

  constructor() {
    super();
    FakeMediaSource.instances.push(this);
  }

  addSourceBuffer() {
    this.sourceBuffer = new FakeSourceBuffer();

    return this.sourceBuffer;
  }

  endOfStream() {
    this.readyState = "ended";
  }

  /** What the browser does once the element loads the MediaSource URL. */
  open() {
    this.readyState = "open";
    this.emit("sourceopen");
  }
}

export function installFakeMediaSource() {
  const g = globalThis as unknown as { MediaSource?: unknown };
  const previous = g.MediaSource;

  FakeMediaSource.instances = [];
  g.MediaSource = FakeMediaSource;

  return () => {
    g.MediaSource = previous;
  };
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

export type PendingSpeechRequest = {
  text: string;
  signal: AbortSignal | null;
  /** Respond with a streaming NDJSON body. Returns controls to push and close it. */
  stream: () => { push: (text: string) => void; close: () => void };
  /** Respond with the whole NDJSON body at once. */
  respond: (text?: string) => void;
  fail: (status: number) => void;
  reject: (error?: unknown) => void;
};

/**
 * Replaces `fetch` for `/api/ai/tts-v2`. Each call waits until the test settles it, so a
 * test can act (Stop, unmount, a second click) while the request is still in flight.
 * An aborted signal rejects the pending call with an AbortError, like the real fetch.
 */
export function installControlledSpeechFetch() {
  const realFetch = globalThis.fetch;
  const requests: PendingSpeechRequest[] = [];
  const encoder = new TextEncoder();

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
      const signal = init?.signal ?? null;

      signal?.addEventListener("abort", () =>
        reject(new DOMException("The operation was aborted.", "AbortError"))
      );

      requests.push({
        text: body.text ?? "",
        signal,
        stream: () => {
          let controller!: ReadableStreamDefaultController<Uint8Array>;

          resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(c) {
                  controller = c;
                },
              })
            )
          );

          return {
            // A cancelled body (the reader gave up after Stop) refuses more data; so does a browser.
            push: (text) => {
              try {
                controller.enqueue(encoder.encode(buildMockNDJSONStream([{ text }])));
              } catch {
                // stream already cancelled
              }
            },
            close: () => {
              try {
                controller.close();
              } catch {
                // stream already cancelled
              }
            },
          };
        },
        respond: (text = "Hello") => resolve(new Response(buildMockNDJSONStream([{ text }]))),
        fail: (status) => resolve(new Response(JSON.stringify({ error: "nope" }), { status })),
        reject: (error = new TypeError("Failed to fetch")) => reject(error),
      });
    })) as typeof fetch;

  return {
    requests,
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

export const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) await tick();
}

/**
 * Waits for a condition, one macrotask at a time. Fixed tick counts are not enough under a full
 * suite: hashing the cache key and the cache lookup can take many ticks before `fetch` runs.
 */
export async function until(condition: () => boolean, label = "condition", maxTicks = 500) {
  for (let i = 0; i < maxTicks; i += 1) {
    if (condition()) return;
    await tick();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** Waits until the speech fetch has been called `count` times. */
export function untilRequests(
  speech: { requests: readonly unknown[] },
  count: number
): Promise<void> {
  return until(() => speech.requests.length >= count, `${count} speech request(s)`);
}
