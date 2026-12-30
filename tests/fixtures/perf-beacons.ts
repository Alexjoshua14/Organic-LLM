import type { Page } from "@playwright/test";

import { PerfBatchSchema, type PerfEvent } from "@/lib/perf/events";

export async function captureBeacons(page: Page) {
  const events: PerfEvent[] = [];
  let requests = 0;
  // WebKit omits Blob bodies from the inspector protocol. Observe the bytes
  // before handing them unchanged to the native beacon and check delivery too.
  await page.exposeFunction("readBeacon", (body: string) => {
    events.push(...PerfBatchSchema.parse(JSON.parse(body)).events);
  });
  await page.addInitScript(() => {
    const send = navigator.sendBeacon.bind(navigator);
    const capture = (window as unknown as { readBeacon: (body: string) => Promise<void> })
      .readBeacon;
    navigator.sendBeacon = (url, body) => {
      if (String(url) === "/api/perf/ingest" && body instanceof Blob)
        void body.text().then(capture);
      return send(url, body);
    };
  });
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/perf/ingest")) requests++;
  });
  return { events, requests: () => requests };
}
