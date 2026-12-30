"use client";

import { useEffect, useState } from "react";

import { MemoryLensOverviewSkeleton } from "./MemoryLensOverviewSkeleton";

type OverviewResult = { overview: string } | { error: string };

function Overview({ selection }: { selection: string }) {
  const [result, setResult] = useState<OverviewResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    void fetch("/api/memory/lens-overview", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: selection,
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json();

        if (controller.signal.aborted) return;
        setResult(
          response.ok && typeof data.overview === "string"
            ? { overview: data.overview }
            : { error: data.error || "Could not load summary." }
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ error: "Could not load summary." });
      });

    return () => controller.abort();
  }, [selection]);

  if (!result) return <MemoryLensOverviewSkeleton />;
  if ("error" in result) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {result.error}
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground leading-relaxed line-clamp-5 whitespace-pre-wrap">
      {result.overview}
    </p>
  );
}

/** A correction can keep the same IDs. No client-side summary survives a new generation. */
export function MemoryLensPageOverview({
  memoryIds,
  generation,
}: {
  memoryIds: string[];
  generation: number;
}) {
  const selection = JSON.stringify({ memoryIds });

  return <Overview key={`${generation}-${selection}`} selection={selection} />;
}
