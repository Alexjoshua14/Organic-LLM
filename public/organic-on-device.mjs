const maxPromptBytes = 4096;
const maxReplyBytes = 16384;
const bridgeName = "organicOnDevice";
const availabilityMessages = new Map([
  ["available", "Ready on this iPhone."],
  ["unsupportedOS", "The Apple on-device model requires iOS 26 or later."],
  ["deviceNotEligible", "This iPhone does not support Apple Intelligence."],
  ["appleIntelligenceNotEnabled", "Turn on Apple Intelligence to use the on-device model."],
  ["modelNotReady", "The model is still preparing. Check availability again in a moment."],
  ["unavailable", "The on-device model is currently unavailable."],
]);

const errorMessages = new Map([
  ["invalid", "The iPhone rejected this request."],
  ["busy", "The previous request is still finishing. Try again in a moment."],
  ["inactive", "Return to the Organic iPhone app and try again."],
  ["cancelled", "Stopped."],
  ["context", "This prompt is too long for the on-device model. Try a shorter prompt."],
  ["blocked", "The on-device model declined this prompt."],
  ["language", "The on-device model does not support the language of this prompt."],
  ["rateLimited", "The on-device model is temporarily rate limited. Try again in a moment."],
  ["timedOut", "The on-device model took too long to reply. Try again."],
  ["failed", "The on-device model could not complete this request."],
]);

export class LocalModelError extends Error {}

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

function callBridge(bridge, message) {
  return Promise.resolve().then(() => bridge.postMessage({ version: 1, ...message }));
}

async function request(bridge, message, timeout, signal) {
  signal?.throwIfAborted();

  let timer;
  let onAbort;
  const interrupted = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new LocalModelError("The iPhone did not reply in time. Try again."));
    }, timeout);
    onAbort = () => reject(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

  try {
    return await Promise.race([callBridge(bridge, message), interrupted]);
  } catch (error) {
    if (message.type === "generate") {
      void callBridge(bridge, { type: "cancel", id: message.id }).catch(() => {});
    }
    if (signal?.aborted || error instanceof LocalModelError) throw error;
    throw new LocalModelError("Could not communicate with the Organic iPhone app.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export function createLocalModel(bridge, createID = () => crypto.randomUUID()) {
  if (typeof bridge?.postMessage !== "function") return null;

  return {
    async availability() {
      const reply = await request(bridge, { type: "availability" }, 5000);
      const message = availabilityMessages.get(reply?.code);
      if (reply?.version !== 1 || !message) {
        throw new LocalModelError("The Organic iPhone app returned an invalid availability response.");
      }
      return { available: reply.code === "available", message };
    },
    async generate(input, signal) {
      const prompt = input.trim();
      if (!prompt || byteLength(prompt) > maxPromptBytes) {
        throw new LocalModelError("Enter a prompt between 1 and 4,096 bytes.");
      }

      const id = createID();
      const reply = await request(bridge, { type: "generate", id, prompt }, 60000, signal);
      signal?.throwIfAborted();
      const invalidReply = "The Organic iPhone app returned an invalid model response.";
      if (reply?.version !== 1 || reply.id !== id) {
        throw new LocalModelError(invalidReply);
      }
      if (reply.code !== "ok") {
        throw new LocalModelError(errorMessages.get(reply.code) ?? availabilityMessages.get(reply.code) ?? invalidReply);
      }
      if (typeof reply.text !== "string" || !reply.text.trim() || byteLength(reply.text) > maxReplyBytes) {
        throw new LocalModelError(invalidReply);
      }
      return reply.text;
    },
  };
}

export function mountLocalChat(document, window) {
  const form = document.getElementById("local-chat");
  const model = document.getElementById("model");
  const availability = document.getElementById("availability");
  const check = document.getElementById("check");
  const prompt = document.getElementById("prompt");
  const send = document.getElementById("send");
  const stop = document.getElementById("stop");
  const status = document.getElementById("turn-status");
  const reply = document.getElementById("reply");
  const response = document.getElementById("response");
  const localModel = createLocalModel(window.webkit?.messageHandlers?.[bridgeName]);
  if (!localModel) return;

  let ready = false;
  let checking = false;
  let active;

  function updateControls() {
    model.disabled = Boolean(active);
    check.disabled = Boolean(active) || checking;
    prompt.disabled = !model.value || !ready || Boolean(active);
    send.disabled = prompt.disabled;
    stop.hidden = !active;
  }

  async function refreshAvailability() {
    if (active || checking) return;
    checking = true;
    ready = false;
    updateControls();
    availability.textContent = "Checking availability…";
    try {
      const result = await localModel.availability();
      ready = result.available;
      availability.textContent = result.message;
    } catch (error) {
      availability.textContent = error.message;
    } finally {
      checking = false;
      updateControls();
    }
  }

  function clearTurn() {
    prompt.value = "";
    status.textContent = "";
    response.textContent = "";
    reply.hidden = true;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (model.value !== "apple" || !ready || active) return;
    const turn = new AbortController();
    active = turn;
    updateControls();
    status.textContent = "Generating on this iPhone…";
    reply.hidden = true;
    response.textContent = "";
    try {
      const text = await localModel.generate(prompt.value, turn.signal);
      if (active !== turn) return;
      response.textContent = text;
      reply.hidden = false;
      status.textContent = "Reply ready.";
    } catch (error) {
      if (active !== turn) return;
      status.textContent = turn.signal.aborted ? "Stopped." : error.message;
    } finally {
      if (active === turn) {
        active = undefined;
        updateControls();
      }
    }
  });

  model.addEventListener("change", () => {
    clearTurn();
    updateControls();
  });
  check.addEventListener("click", refreshAvailability);
  stop.addEventListener("click", () => active?.abort());
  window.addEventListener("pagehide", () => {
    active?.abort();
    active = undefined;
    clearTurn();
    updateControls();
  });
  window.addEventListener("pageshow", () => void refreshAvailability());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) active?.abort();
    else void refreshAvailability();
  });
  check.hidden = false;
  void refreshAvailability();
}

if (typeof document !== "undefined" && document.getElementById("local-chat")) {
  mountLocalChat(document, window);
}
