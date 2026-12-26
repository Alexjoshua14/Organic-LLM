"use client";

import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import {
  acceptErgonReplay,
  createErgonReplay,
  ERGON_REPLAY_DESTINATIONS,
  initialErgonReplayTicket,
  type ErgonReplay,
  type ErgonReplayDestination,
} from "@/lib/jev-stage/ergon-replay";

const endpoint = "/api/prototypes/jev-stage/ergon";

type Issue = { id: string; title: string; status: string; url: string };
type Verdict = { outcome: "quiet" } | { outcome: "notable"; reply: string | null };

export function ErgonReplayLab() {
  const [following, setFollowing] = useState(false);
  const [destination, setDestination] = useState<ErgonReplayDestination>("Jev Stage");
  const received = useRef(new Set<string>());
  const [event, setEvent] = useState<ErgonReplay | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [replayStatus, setReplayStatus] = useState("");
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [searchStatus, setSearchStatus] = useState("");
  const [searching, setSearching] = useState(false);

  const ticket = event?.after ?? initialErgonReplayTicket();
  const next = !event ? "quiet" : event.scenario === "quiet" && !failed ? "blocked" : null;

  function toggleFollow() {
    setFollowing(!following);
    received.current.clear();
    setEvent(null);
    setVerdict(null);
    setFailed(false);
    setReplayStatus(
      following ? "Sample watch cleared." : `Simulating a ${destination} watch for ${ticket.id}.`
    );
  }

  async function deliver(update: ErgonReplay) {
    if (!following || running) return;

    if (!acceptErgonReplay(update, received.current)) {
      setReplayStatus("Duplicate delivery ignored. No new model call.");

      return;
    }

    setEvent(update);
    await checkHeartbeat(update);
  }

  async function checkHeartbeat(update: ErgonReplay) {
    setVerdict(null);
    setFailed(false);
    setReplayStatus("Jev is checking the update.");
    setRunning(true);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario: update.scenario, destination }),
      });
      const result: Verdict | { error: string } = await response.json();

      if ("error" in result) {
        setFailed(true);
        setReplayStatus(result.error);

        return;
      }

      if (!response.ok) throw new Error("Replay failed");

      setVerdict(result);
      setReplayStatus(
        result.outcome === "quiet"
          ? "Quiet. No sample reply needed."
          : "Notable. Jev requested a sample reply."
      );
    } catch {
      setFailed(true);
      setReplayStatus("Could not evaluate the update.");
    } finally {
      setRunning(false);
    }
  }

  async function search(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();

    if (!query.trim() || searching) return;

    setSearching(true);
    setSearchStatus("Searching Ergon…");

    try {
      const response = await fetch(`${endpoint}?${new URLSearchParams({ query: query.trim() })}`);
      const result: { issues: Issue[] } | { error: string } = await response.json();

      if ("error" in result) {
        setIssues([]);
        setIssue(null);
        setSearchStatus(result.error);

        return;
      }

      setIssues(result.issues);
      setIssue(null);
      setSearchStatus(
        result.issues.length ? `${result.issues.length} tickets found.` : "No matching tickets."
      );
    } catch {
      setIssues([]);
      setIssue(null);
      setSearchStatus("Ergon search is unavailable.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="grid items-start gap-stack-lg md:grid-cols-2">
      <section
        aria-labelledby="replay-title"
        className="grid gap-stack-md rounded-xl border bg-card p-inset-md"
      >
        <h2 id="replay-title" className="font-semibold">
          Simulated watch
        </h2>
        <p className="text-sm text-muted-foreground">
          Replies appear only here. The demo never sends updates to your threads.
        </p>
        <fieldset className="flex flex-wrap gap-inline-md" disabled={following}>
          <legend className="mb-stack-sm text-sm text-muted-foreground">
            Simulated destination
          </legend>
          {ERGON_REPLAY_DESTINATIONS.map((target) => (
            <label key={target} className="flex min-h-11 items-center gap-inline-sm text-sm">
              <input
                className="organic-focus"
                type="radio"
                name="destination"
                checked={destination === target}
                onChange={() => setDestination(target)}
              />
              {target}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-stack-xs rounded-lg border p-inset-sm">
          <p className="text-xs text-muted-foreground">{ticket.id}</p>
          <p className="font-medium">{ticket.title}</p>
          <p className="text-sm text-muted-foreground">
            {ticket.status} · Updated at {ticket.updatedAt}
          </p>
        </div>
        <div className="flex flex-wrap gap-inline-sm">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={toggleFollow}
            disabled={running}
          >
            {following ? "Unfollow" : "Follow sample ticket"}
          </Button>
          {following && next ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => void deliver(createErgonReplay(next))}
              disabled={running}
            >
              {next === "quiet" ? "Replay timestamp change" : "Replay blocker"}
            </Button>
          ) : null}
          {event && failed ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={running}
              onClick={() => void checkHeartbeat(event)}
            >
              Retry heartbeat
            </Button>
          ) : null}
          {event ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={running}
              onClick={() => void deliver(event)}
            >
              Replay same delivery
            </Button>
          ) : null}
        </div>
        <p role="status" className="min-h-6 text-sm text-muted-foreground">
          {replayStatus}
        </p>
        {event ? (
          <div className="grid gap-stack-sm">
            <h3 className="font-medium">What changed</h3>
            <ul className="grid gap-stack-xs text-sm">
              {event.deltas.map((delta) => (
                <li key={delta.field}>
                  {delta.field === "status" ? "Status" : "Updated at"} · {delta.before} →{" "}
                  {delta.after}
                </li>
              ))}
            </ul>
            <details>
              <summary className="organic-focus cursor-pointer text-sm">
                Before and after snapshots
              </summary>
              <pre className="mt-stack-sm overflow-x-auto rounded-lg border p-inset-sm text-xs">
                {JSON.stringify(
                  { before: event.before, after: event.after, deltas: event.deltas },
                  null,
                  2
                )}
              </pre>
            </details>
          </div>
        ) : null}
        {verdict?.outcome === "notable" ? (
          <div className="grid gap-stack-xs rounded-lg border p-inset-sm">
            <h3 className="text-sm font-medium">{destination} · Sample reply</h3>
            <p className="text-sm">{verdict.reply ?? "The model did not return a sample reply."}</p>
          </div>
        ) : null}
      </section>

      <section
        aria-labelledby="search-title"
        className="grid gap-stack-md rounded-xl border bg-card p-inset-md"
      >
        <h2 id="search-title" className="font-semibold">
          Ergon workspace search
        </h2>
        <p className="text-sm text-muted-foreground">
          Search reads live tickets from your connected workspace. Only DEMO-42 can be followed
          here.
        </p>
        <form onSubmit={search} className="grid gap-stack-sm">
          <label htmlFor="ergon-search" className="text-sm">
            Ticket ID or keywords
          </label>
          <div className="flex flex-wrap gap-inline-sm">
            <Input
              id="ergon-search"
              className="min-h-11 min-w-0 flex-1"
              value={query}
              maxLength={120}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              className="min-h-11"
              disabled={searching || !query.trim()}
            >
              Search
            </Button>
          </div>
        </form>
        <p role="status" className="min-h-6 text-sm text-muted-foreground">
          {searchStatus}
        </p>
        {issues.length ? (
          <ul className="grid gap-stack-xs">
            {issues.map((result) => (
              <li key={result.id}>
                <button
                  type="button"
                  className="organic-focus min-h-11 w-full rounded-md p-inset-sm text-left text-sm hover:underline"
                  aria-pressed={issue?.id === result.id}
                  onClick={() => setIssue(result)}
                >
                  {result.id} · {result.title}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {issue ? (
          <div className="grid gap-stack-xs rounded-lg border p-inset-sm">
            <p className="text-xs text-muted-foreground">
              {issue.id} · {issue.status}
            </p>
            <p className="font-medium">{issue.title}</p>
            <a
              href={issue.url}
              className="organic-focus flex min-h-11 w-fit items-center text-sm underline"
            >
              Open in Ergon
            </a>
          </div>
        ) : null}
      </section>
    </div>
  );
}
