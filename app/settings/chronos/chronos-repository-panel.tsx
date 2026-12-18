"use client";

import type { ChronosRepositorySummary } from "@/lib/connectors/chronos-repository";

import { useAuth } from "@clerk/nextjs";
import { useState } from "react";

import { Button } from "@/components/third-party/ui/button";

type RepositoryProps = { repository: string; href: string };

export function ChronosRepositoryPanel({
  ownerId,
  repository,
  href,
}: RepositoryProps & { ownerId: string }) {
  const { userId, sessionId } = useAuth();

  if (userId !== ownerId || !sessionId) return null;

  return <RepositorySnapshot key={sessionId} repository={repository} href={href} />;
}

function RepositorySnapshot({ repository, href }: RepositoryProps) {
  const [snapshot, setSnapshot] = useState<ChronosRepositorySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function readRepository() {
    setLoading(true);
    setError(null);
    setSnapshot(null);

    try {
      const params = new URLSearchParams({ repo: repository });
      const response = await fetch(`/api/connectors/chronos/repository?${params}`, {
        cache: "no-store",
      });

      if (response.ok) {
        setSnapshot(await response.json());
      } else {
        setError(
          response.status === 429
            ? "Read limit reached. Try again later."
            : "Chronos could not read this repository."
        );
      }
    } catch {
      setError("Chronos could not read this repository.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="chronos-title" className="flex flex-col gap-stack-lg">
      <h1 id="chronos-title" className="text-xl font-semibold text-foreground">
        Chronos
      </h1>
      <p className="break-all text-sm text-foreground">{repository}</p>
      <p className="text-sm text-muted-foreground">
        Reading the repository sends its name and your Organic account ID to Chronos.
      </p>
      <div className="flex flex-wrap gap-inline-sm">
        <Button type="button" className="min-h-11" disabled={loading} onClick={readRepository}>
          {loading ? "Reading repository…" : "Read repository"}
        </Button>
        <Button asChild variant="outline" className="min-h-11">
          <a href={href} referrerPolicy="no-referrer">
            Open graph in Chronos
          </a>
        </Button>
      </div>
      {error && (
        <p role="status" className="text-sm text-muted-foreground">
          {error}
        </p>
      )}
      {snapshot && (
        <dl aria-live="polite" className="flex flex-col gap-stack-sm text-sm">
          <div>
            <dt className="text-muted-foreground">Default branch</dt>
            <dd className="break-all text-foreground">{snapshot.defaultBranch}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Latest commit</dt>
            <dd className="break-all font-mono text-foreground">{snapshot.headSha}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
