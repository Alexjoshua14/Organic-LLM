// This document intentionally bypasses the app layout and its chat, auth, and telemetry clients.
export function GET() {
  const nonce = crypto.randomUUID();
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

  return new Response(
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>On-device chat · Organic LLM</title>
  <style nonce="${nonce}">
    body { font-family: system-ui, sans-serif; overflow-wrap: anywhere; }
    textarea, select, button { font: inherit; }
    textarea { display: block; box-sizing: border-box; width: 100%; resize: vertical; }
    :is(textarea, select, button):focus-visible { background: Highlight; color: HighlightText; }
    #response { white-space: pre-wrap; }
  </style>
  <script type="module" nonce="${nonce}" src="/organic-on-device.mjs"></script>
</head>
<body>
  <main>
    <h1>On-device chat</h1>
    <p>Organic processes prompts and replies on this iPhone. Each prompt starts a new turn.</p>
    <form id="local-chat">
      <p>
        <label for="model">Model</label>
        <select id="model" disabled>
          <option value="">Choose a model</option>
          <option value="apple">Apple on-device model</option>
        </select>
      </p>
      <p id="availability" role="status">Open this page in the Organic iPhone app.</p>
      <button id="check" type="button" hidden>Check availability</button>
      <p><label for="prompt">Prompt</label></p>
      <p id="keyboard-privacy">A third-party keyboard with Full Access can send what you type to its provider.</p>
      <textarea id="prompt" rows="4" required disabled autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off" aria-describedby="keyboard-privacy" dir="auto"></textarea>
      <p>
        <button id="send" type="submit" disabled>Send</button>
        <button id="stop" type="button" hidden>Stop</button>
      </p>
    </form>
    <p id="turn-status" role="status"></p>
    <section id="reply" aria-labelledby="reply-title" hidden>
      <h2 id="reply-title">Reply</h2>
      <p id="response" dir="auto"></p>
    </section>
  </main>
</body>
</html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": policy,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Organic-On-Device": "1",
      },
    }
  );
}
