"use client";

/** No identifiers or memory content cross the tab boundary. Reload from the signed-in server. */
const CHANGE = "organic:memory-changed";
let channel: BroadcastChannel | undefined;
let subscribers = 0;

function notify() {
  window.dispatchEvent(new window.Event(CHANGE));
}

function openChannel() {
  try {
    return new window.BroadcastChannel(CHANGE);
  } catch {
    // BroadcastChannel isn't available in every browser or storage partition.
    return undefined;
  }
}

export function announceMemoryChange() {
  notify();
  const sender = channel ?? openChannel();

  try {
    sender?.postMessage("invalidate");
  } catch {
    // A closing tab can lose its channel after the server has already confirmed a change.
  } finally {
    if (sender !== channel) sender?.close();
  }
}

export function subscribeMemoryChange(onChange: () => void) {
  const resume = (event: PageTransitionEvent) => {
    if (event.persisted) onChange();
  };

  window.addEventListener("pageshow", resume);
  window.addEventListener(CHANGE, onChange);
  if (++subscribers === 1) {
    channel = openChannel();
    if (channel) channel.onmessage = notify;
  }

  return () => {
    window.removeEventListener("pageshow", resume);
    window.removeEventListener(CHANGE, onChange);
    if (--subscribers === 0) {
      channel?.close();
      channel = undefined;
    }
  };
}
