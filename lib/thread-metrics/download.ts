/** Fetches a thread's metrics and saves the file. Throws with a message fit to show. */
export async function downloadThreadMetrics(threadId: string): Promise<void> {
  const response = await fetch(`/api/admin/threads/${encodeURIComponent(threadId)}/metrics`);

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;

    throw new Error(body?.error ?? "Couldn’t export this thread’s metrics");
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");

  link.href = url;
  link.download = name ?? "thread-metrics.json";
  document.body.append(link);
  link.click();
  link.remove();
  // Safari starts the download after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
