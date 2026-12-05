"use client";

import type {
  ResearchClaimView,
  ResearchReportBlock,
  ResearchSourceSummary,
} from "@/lib/schemas/gen-ui/research-report";

import { useEffect, useId, useRef, useState } from "react";
import { ExternalLink, BookOpen } from "lucide-react";

import { spacing } from "@/lib/design-tokens/spacing";
import {
  RESEARCH_ISSUE_LABELS,
  ResearchSourceSliceSchema,
} from "@/lib/schemas/gen-ui/research-report";
import { GenUIMarkdown } from "@/components/chat/gen-ui/GenUIMarkdown";
import { GrowToggle } from "@/components/chat/gen-ui/GrowToggle";
import { CompositionBar } from "@/components/design-system/composition-bar";
import { cn } from "@/lib/utils";

/**
 * Research report spacing — one shared edge and token roles only.
 * @see docs/design/spacing.md
 */
export const researchSpacing = {
  /** Shared left edge for section headers, bands, lists, and rows. */
  sectionInset: "px-inset-sm",
  /** Divider rule + stack below it (mirrors spacing.card.section rhythm). */
  sectionAfterRule: "border-t border-border/40 pt-stack-lg sm:pt-stack-md",
  /** Header band height/padding — Findings, Limitations, Sources. */
  sectionHeader:
    "flex min-h-11 w-full items-center justify-between gap-inline-sm px-inset-sm py-stack-sm",
  /** Body under a section header — same inset as the header. */
  sectionBody: "px-inset-sm pt-stack-sm pb-stack-sm",
  /** Padded action controls (Inspect source, Open original, …). */
  controlPad: "px-inset-md py-inset-sm",
} as const;

/** Hover = muted wash; keyboard focus = inverted fill + underline (no focus rings). */
const controlFocus =
  "text-xs font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:bg-foreground focus-visible:text-background focus-visible:underline focus-visible:underline-offset-4";
const controlClass = cn(
  "inline-flex min-h-11 items-center rounded-lg",
  researchSpacing.controlPad,
  controlFocus
);
/** The full card opens supporting sections with this many items; the rest grow in place. */
const VISIBLE_LIMITATIONS = 2;
const VISIBLE_SOURCES = 3;

const labelClass = "text-2xs font-semibold uppercase tracking-widest text-muted-foreground";
const linkClass =
  "underline underline-offset-2 focus-visible:outline-none focus-visible:bg-foreground focus-visible:text-background focus-visible:decoration-2";

function displayDate(value: string) {
  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function CapturedTextReader({
  threadId,
  sourceId,
  page,
}: {
  threadId: string;
  sourceId: string;
  page?: number;
}) {
  const [text, setText] = useState("");
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ offset: String(offset), limit: "12000" });

    if (page !== undefined) query.set("page", String(page));
    setLoading(true);
    setError("");
    fetch(
      `/api/chat/${encodeURIComponent(threadId)}/research/sources/${encodeURIComponent(sourceId)}?${query}`,
      { signal: controller.signal, cache: "no-store" }
    )
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Could not load this saved source. Try again or open the original.");
        const slice = ResearchSourceSliceSchema.parse(await response.json());

        if (controller.signal.aborted) return;
        setText((previous) =>
          offset === 0 ? slice.untrustedText : previous + slice.untrustedText
        );
        setNextOffset(slice.nextOffset);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Could not load this saved source. Try again or open the original.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [threadId, sourceId, page, offset, attempt]);

  return (
    <div className={spacing.card.blockItems} aria-busy={loading}>
      {text ? (
        <textarea
          className="max-h-96 w-full resize-y overflow-y-auto overscroll-contain rounded-lg border border-border/40 bg-background/40 p-inset-md font-sans text-sm leading-relaxed text-foreground/85 focus-visible:outline-none focus-visible:bg-muted focus-visible:text-foreground focus-visible:border-foreground"
          readOnly
          rows={12}
          value={text}
          aria-label="Captured source text"
        />
      ) : null}
      {loading ? (
        <p role="status" className="text-xs text-muted-foreground">
          Reading saved text…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-muted-foreground">
          {error}
        </p>
      ) : null}
      {error ? (
        <button
          type="button"
          className={controlClass}
          onClick={() => setAttempt((previous) => previous + 1)}
        >
          Try again
        </button>
      ) : null}
      {!loading && !error && nextOffset !== null ? (
        <button type="button" className={controlClass} onClick={() => setOffset(nextOffset)}>
          Read more captured text
        </button>
      ) : null}
      {!loading && !error && !text ? (
        <p className="text-xs text-muted-foreground">No readable text was captured.</p>
      ) : null}
    </div>
  );
}

export function ResearchSourceCard({
  source,
  threadId,
  index,
  inspection = 0,
}: {
  source: ResearchSourceSummary;
  threadId?: string;
  index: number;
  inspection?: number;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // "Inspect source" from a finding opens this row and brings it into view.
  const [seenInspection, setSeenInspection] = useState(inspection);

  if (inspection !== seenInspection) {
    setSeenInspection(inspection);
    if (inspection) setOpen(true);
  }

  useEffect(() => {
    if (inspection) rowRef.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  }, [inspection]);

  const [readText, setReadText] = useState(false);
  const [page, setPage] = useState("");
  const scope = source.excerptOnly
    ? "Search excerpt"
    : source.truncated
      ? "Partial capture"
      : "Captured page";
  const hostname = new URL(source.url).hostname.replace(/^www\./, "");

  return (
    <div
      ref={rowRef}
      data-open={open || undefined}
      className="group/source min-w-0 border-b border-border/40 last:border-b-0"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          controlFocus,
          "flex min-h-11 w-full items-start gap-inline-sm rounded-none px-0 py-stack-sm text-left"
        )}
      >
        <span className="mt-stack-xs flex size-6 shrink-0 items-center justify-center rounded-md border border-border/50 font-mono text-2xs text-muted-foreground group-data-open/source:border-foreground/40 group-data-open/source:text-foreground">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium leading-snug">
            {source.title || hostname}
          </span>
          <span className="mt-stack-xs flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs text-2xs font-normal text-muted-foreground">
            <span>{hostname}</span>
            <span>{scope}</span>
          </span>
        </span>
        {/* Says what the row does, in words: no chevron. */}
        <span className="mt-stack-xs shrink-0 text-2xs font-medium text-muted-foreground">
          {open ? "Hide" : "Details"}
        </span>
      </button>
      {open ? (
        <div className={cn("pb-stack-md", spacing.card.section)}>
          {source.synopsis ? (
            <p className="text-sm leading-relaxed text-foreground/80">{source.synopsis}</p>
          ) : null}
          {source.takeaways.length ? (
            <div className={spacing.card.labelStack}>
              <p className={labelClass}>Lyra’s takeaways</p>
              <ul
                className={cn(
                  "list-disc list-inside text-sm leading-relaxed text-foreground/90",
                  spacing.card.blockItems
                )}
              >
                {source.takeaways.map((takeaway, i) => (
                  <li key={i}>{takeaway}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className={spacing.card.labelStack}>
            <p className={labelClass}>Captured excerpt</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
              {source.preview || "No preview available."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-inline-sm gap-y-stack-sm text-2xs text-muted-foreground">
            <span>
              {source.provider === "exa"
                ? "Exa"
                : source.provider === "docling"
                  ? "Docling"
                  : "Firecrawl"}
            </span>
            <span>Captured {displayDate(source.fetchedAt)}</span>
            {source.publishedAt ? <span>Published {displayDate(source.publishedAt)}</span> : null}
            <span>{new Intl.NumberFormat().format(source.capturedChars)} characters</span>
          </div>
          <div className={cn("flex flex-wrap items-center", spacing.gap.sm)}>
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(controlClass, spacing.gap.sm, "border border-border/50")}
            >
              Open original <ExternalLink className="size-3" aria-hidden />
            </a>
            {threadId ? (
              <button
                type="button"
                className={cn(controlClass, spacing.gap.sm)}
                onClick={() => setReadText((previous) => !previous)}
                aria-expanded={readText}
              >
                <BookOpen className="size-3" aria-hidden />
                {readText ? "Close captured text" : "Read captured text"}
              </button>
            ) : null}
          </div>
          {readText && threadId ? (
            <div className={spacing.card.block}>
              {source.pages.length ? (
                <label
                  className={cn(
                    "flex flex-wrap items-center text-xs text-muted-foreground",
                    spacing.gap.sm
                  )}
                >
                  Document page
                  <select
                    value={page}
                    onChange={(event) => setPage(event.target.value)}
                    className={cn(controlClass, "border border-border/50 bg-background")}
                  >
                    <option value="">All captured text</option>
                    {source.pages.map((number) => (
                      <option key={number} value={String(number)}>
                        Page {number}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <CapturedTextReader
                key={page}
                threadId={threadId}
                sourceId={source.id}
                page={page ? Number(page) : undefined}
              />
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {source.excerptOnly
                  ? "This snapshot contains search excerpts. It is not a full article."
                  : source.truncated
                    ? "This capture is partial. Open the original to inspect the complete source."
                    : "This is the text captured during research; the original page may have changed."}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ResearchClaimCard({
  claim,
  sourceNumbers,
  onInspectSource,
}: {
  claim: ResearchClaimView;
  sourceNumbers?: Map<string, number>;
  onInspectSource?: (sourceId: string) => void;
}) {
  const titleId = useId();
  const [showEvidence, setShowEvidence] = useState(false);
  const sourceIds = [...new Set(claim.evidence.map((evidence) => evidence.sourceId))];

  return (
    <article
      aria-labelledby={titleId}
      className={cn("min-w-0 py-stack-md", spacing.card.blockItems)}
    >
      <div className={spacing.card.labelStack}>
        <h4 id={titleId} className="text-sm font-medium leading-snug text-foreground">
          <GenUIMarkdown inline>{claim.statement}</GenUIMarkdown>
        </h4>
        {claim.assessment ? (
          <GenUIMarkdown className="space-y-stack-xs text-sm leading-relaxed text-foreground/80">
            {claim.assessment}
          </GenUIMarkdown>
        ) : null}
      </div>

      <p className="text-2xs leading-relaxed text-muted-foreground">
        {claim.issues.length
          ? claim.issues.map((issue) => RESEARCH_ISSUE_LABELS[issue]).join(" · ")
          : claim.evidence.length
            ? "Quotes match captured sources"
            : "No evidence has been attached to this claim."}
      </p>

      {claim.evidence.length ? (
        <div>
          <button
            type="button"
            aria-expanded={showEvidence}
            onClick={() => setShowEvidence((v) => !v)}
            className={cn(
              controlFocus,
              "flex min-h-11 w-fit items-center gap-inline-sm px-0 py-stack-sm"
            )}
          >
            <BookOpen className="size-3.5 shrink-0" aria-hidden />
            {showEvidence ? "Hide evidence" : `Inspect evidence · ${claim.evidence.length}`}
          </button>
          {showEvidence ? (
            <div className={cn("border-t border-border/30 pt-stack-sm", spacing.card.blockItems)}>
              {claim.evidence.map((evidence, index) => (
                <figure key={`${evidence.sourceId}-${index}`} className={spacing.card.labelStack}>
                  <figcaption
                    className={cn(
                      "flex flex-wrap items-center text-xs text-muted-foreground",
                      spacing.gap.sm
                    )}
                  >
                    <span
                      className={cn(
                        "font-medium capitalize",
                        evidence.relation === "contradicts" && "text-accent-warm"
                      )}
                    >
                      {evidence.relation}
                    </span>
                    {evidence.url ? (
                      <a
                        href={evidence.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={linkClass}
                      >
                        {evidence.title || evidence.sourceId}
                      </a>
                    ) : (
                      <span>{evidence.title || evidence.sourceId}</span>
                    )}
                    {evidence.page ? <span>Page {evidence.page}</span> : null}
                  </figcaption>
                  <blockquote className="whitespace-pre-wrap break-words border-l border-border pl-inset-md text-sm leading-relaxed text-foreground/85">
                    {evidence.quote}
                    {evidence.quoteTruncated ? "…" : ""}
                  </blockquote>
                </figure>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {onInspectSource && sourceIds.length ? (
        <div
          className={cn("flex flex-wrap items-center", spacing.gap.sm)}
          aria-label="Finding sources"
        >
          {sourceIds.map((sourceId) => {
            const number = sourceNumbers?.get(sourceId);

            return number ? (
              <button
                key={sourceId}
                type="button"
                className={cn(controlClass, "border border-border/50")}
                onClick={() => onInspectSource(sourceId)}
              >
                Inspect source {number}
              </button>
            ) : (
              <span key={sourceId} className="text-xs text-muted-foreground">
                Source unavailable · {sourceId}
              </span>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}

type ClaimVerdict = "supported" | "partial" | "contested" | "unsupported";

/** Verdict order and colours: theme tokens, warm for contested, as everywhere in Gen UI. */
/** Theme colours as CSS values: the verdict bar is the app's shared CompositionBar. */
const CLAIM_VERDICTS: readonly { key: ClaimVerdict; label: string; color: string }[] = [
  { key: "supported", label: "Quotes match", color: "var(--color-accent)" },
  {
    key: "partial",
    label: "Partial sources",
    color: "color-mix(in oklab, var(--foreground) 40%, transparent)",
  },
  { key: "contested", label: "Contested", color: "var(--color-accent-warm)" },
  {
    key: "unsupported",
    label: "Unsupported",
    color: "color-mix(in oklab, var(--muted-foreground) 35%, transparent)",
  },
];

/** Same reading of `issues` the full card spells out under each finding. */
function claimVerdict(claim: ResearchClaimView): ClaimVerdict {
  if (
    claim.issues.includes("contradictory_evidence") ||
    claim.evidence.some((evidence) => evidence.relation === "contradicts")
  )
    return "contested";
  if (
    !claim.evidence.length ||
    claim.issues.some(
      (issue) =>
        issue === "no_supporting_evidence" ||
        issue === "missing_source" ||
        issue === "quote_mismatch"
    )
  )
    return "unsupported";

  return claim.issues.length ? "partial" : "supported";
}

/** Source chips shown before the rest collapse into a "+N" chip. */
const CONDENSED_SOURCES = 3;

/**
 * Condensed: header and summary, a verdict distribution bar over the findings, a numbered
 * source strip and a limitations badge. Findings and limitations open behind one disclosure.
 */
function ResearchReportCondensed({
  block,
  partial,
}: {
  block: ResearchReportBlock;
  partial?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [verdictFocus, setVerdictFocus] = useState<string | null>(null);
  const counts = new Map<ClaimVerdict, number>();

  for (const claim of block.claims) {
    const verdict = claimVerdict(claim);

    counts.set(verdict, (counts.get(verdict) ?? 0) + 1);
  }

  const verdicts = CLAIM_VERDICTS.filter(({ key }) => counts.get(key));
  const shownSources = block.sources.slice(0, CONDENSED_SOURCES);
  const moreSources = block.sources.length - shownSources.length;

  return (
    <section
      className={cn("min-w-0 text-foreground", spacing.card.blockItems)}
      aria-label={block.title}
      data-research-spacing="condensed"
    >
      <header className={spacing.card.labelStack}>
        <p className={labelClass}>Lyra · Research</p>
        <h3 className="text-base font-semibold leading-snug tracking-tight">{block.title}</h3>
        <GenUIMarkdown className="line-clamp-3 space-y-stack-xs text-sm leading-relaxed text-foreground/85">
          {block.summary}
        </GenUIMarkdown>
      </header>

      {verdicts.length ? (
        <div className={spacing.card.labelStack}>
          {/* The app's one composition bar; tapping a segment lights its legend entry. */}
          <CompositionBar
            label="Findings by verdict"
            selectedId={verdictFocus}
            onSelectionChange={setVerdictFocus}
            segments={verdicts.map(({ key, label, color }) => ({
              id: key,
              value: counts.get(key) ?? 0,
              color,
              ariaLabel: `${label}: ${counts.get(key) ?? 0}`,
            }))}
          />
          <ul
            aria-label="Findings by verdict"
            className="flex flex-wrap gap-x-inline-md gap-y-stack-xs text-2xs text-muted-foreground"
          >
            {verdicts.map(({ key, label, color }) => (
              <li
                key={key}
                className={cn(
                  "inline-flex items-center gap-inline-xs",
                  verdictFocus === key && "text-foreground"
                )}
              >
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {label}
                <span className="font-mono tabular-nums text-foreground">{counts.get(key)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-2xs text-muted-foreground">
          {partial ? "Findings are still arriving." : "No findings recorded."}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-inline-xs">
        {shownSources.length ? (
          <ul aria-label="Sources" className="flex min-w-0 flex-wrap items-center gap-inline-xs">
            {shownSources.map((source, index) => (
              <li key={source.id} className="min-w-0 max-w-full">
                {/* Static chip: the sources stay reachable through the findings' evidence. */}
                <span
                  title={source.title || undefined}
                  className="inline-flex max-w-full items-center gap-inline-xs rounded-md border border-border/50 py-0.5 pl-0.5 pr-inset-sm text-2xs text-muted-foreground"
                >
                  <span
                    aria-hidden
                    className="flex size-4 shrink-0 items-center justify-center rounded-sm bg-muted/50 font-mono"
                  >
                    {index + 1}
                  </span>
                  <span className="truncate">
                    {new URL(source.url).hostname.replace(/^www\./, "")}
                  </span>
                </span>
              </li>
            ))}
            {moreSources > 0 ? (
              <li className="px-inset-sm text-2xs text-muted-foreground">+{moreSources}</li>
            ) : null}
          </ul>
        ) : null}
        {block.limitations.length ? (
          <span className="rounded-full bg-accent-warm/15 px-inset-sm py-0.5 text-2xs font-medium text-foreground">
            {block.limitations.length}{" "}
            {block.limitations.length === 1 ? "limitation" : "limitations"}
          </span>
        ) : null}
      </div>

      {block.claims.length || block.limitations.length ? (
        // Findings grow in place under the verdict bar: no chevron, no separate block.
        <div>
          {revealed ? (
            <div className={spacing.card.blockItems}>
              <div className="divide-y divide-border/30">
                {block.claims.map((claim) => (
                  <ResearchClaimCard key={claim.id} claim={claim} />
                ))}
              </div>
              {block.limitations.length ? (
                <ul
                  aria-label="Limitations and open questions"
                  className={cn(
                    "list-disc list-inside text-sm leading-relaxed text-muted-foreground",
                    spacing.card.listItems
                  )}
                >
                  {block.limitations.map((limitation, index) => (
                    <li key={index}>{limitation}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <GrowToggle
            expanded={revealed}
            label={`Show findings${block.limitations.length ? " & limitations" : ""}`}
            onToggle={() => setRevealed((v) => !v)}
          />
        </div>
      ) : null}
    </section>
  );
}

export function ResearchReport({
  block,
  partial,
  condensed = false,
}: {
  block: ResearchReportBlock;
  partial?: boolean;
  condensed?: boolean;
}) {
  const [inspections, setInspections] = useState<Record<string, number>>({});
  const [showAllLimitations, setShowAllLimitations] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);

  if (condensed) return <ResearchReportCondensed block={block} partial={partial} />;

  const sourceNumbers = new Map(block.sources.map((source, index) => [source.id, index + 1]));

  const inspectSource = (sourceId: string) => {
    // A source past the first few grows the list so the inspected row is there to open.
    if ((sourceNumbers.get(sourceId) ?? 0) > VISIBLE_SOURCES) setShowAllSources(true);
    setInspections((previous) => ({
      ...previous,
      [sourceId]: (previous[sourceId] ?? 0) + 1,
    }));
  };

  return (
    <section
      className={cn("min-w-0 text-foreground", spacing.card.section)}
      aria-label={block.title}
      data-research-spacing="card"
    >
      <header className={cn(researchSpacing.sectionInset, spacing.card.labelStack)}>
        <p className={labelClass}>Lyra · Research</p>
        <h3 className="text-lg font-semibold leading-snug tracking-tight">{block.title}</h3>
        <GenUIMarkdown className="space-y-stack-sm text-sm leading-relaxed text-foreground/85">
          {block.summary}
        </GenUIMarkdown>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {block.claims.length} {block.claims.length === 1 ? "finding" : "findings"} ·{" "}
          {block.sources.length} {block.sources.length === 1 ? "source" : "sources"}
          {partial ? " · Report arriving" : ""}
        </p>
      </header>

      <section
        aria-label="Findings and evidence"
        className={researchSpacing.sectionAfterRule}
        data-research-section="findings"
      >
        <div className={researchSpacing.sectionHeader} data-research-section-header="findings">
          <h4 className={labelClass}>Findings</h4>
        </div>
        {block.claims.length ? (
          <div className={cn(researchSpacing.sectionInset, "divide-y divide-border/30")}>
            {block.claims.map((claim) => (
              <ResearchClaimCard
                key={claim.id}
                claim={claim}
                sourceNumbers={sourceNumbers}
                onInspectSource={inspectSource}
              />
            ))}
          </div>
        ) : (
          <p
            className={cn(
              researchSpacing.sectionBody,
              "text-sm leading-relaxed text-muted-foreground"
            )}
          >
            {partial
              ? "Findings are still arriving."
              : "No findings have been recorded for this report. The source notes below remain available to inspect."}
          </p>
        )}
      </section>

      {/* Supporting sections open with their first few items; the rest grow in place below. */}
      {block.limitations.length ? (
        <section
          aria-label="Limitations and open questions"
          className={researchSpacing.sectionAfterRule}
          data-research-section="limitations"
        >
          <div className={researchSpacing.sectionHeader} data-research-section-header="limitations">
            <h4 className={labelClass}>
              Limitations & open questions · {block.limitations.length}
            </h4>
          </div>
          <ul
            className={cn(
              researchSpacing.sectionBody,
              "list-disc list-inside text-sm leading-relaxed text-muted-foreground",
              spacing.card.blockItems
            )}
          >
            {(showAllLimitations
              ? block.limitations
              : block.limitations.slice(0, VISIBLE_LIMITATIONS)
            ).map((limitation, index) => (
              <li key={index}>{limitation}</li>
            ))}
          </ul>
          {block.limitations.length > VISIBLE_LIMITATIONS ? (
            <GrowToggle
              className={researchSpacing.sectionInset}
              expanded={showAllLimitations}
              more={block.limitations.length - VISIBLE_LIMITATIONS}
              onToggle={() => setShowAllLimitations((v) => !v)}
            />
          ) : null}
        </section>
      ) : null}

      <section
        aria-label="Sources"
        className={researchSpacing.sectionAfterRule}
        data-research-section="sources"
      >
        <div className={researchSpacing.sectionHeader} data-research-section-header="sources">
          <h4 className={labelClass}>Sources · {block.sources.length}</h4>
        </div>
        <div className={cn(researchSpacing.sectionBody, spacing.card.blockItems)}>
          <p className="text-2xs leading-relaxed text-muted-foreground">
            Inspect the captured material behind the findings. Synopses and takeaways are Lyra’s
            interpretation.
          </p>
          {(showAllSources ? block.sources : block.sources.slice(0, VISIBLE_SOURCES)).map(
            (source, index) => (
              <ResearchSourceCard
                key={source.id}
                source={source}
                threadId={block.threadId}
                index={index}
                inspection={inspections[source.id]}
              />
            )
          )}
          {!block.sources.length ? (
            <p className="text-sm text-muted-foreground">
              {partial ? "Sources are still arriving." : "No captured sources are available."}
            </p>
          ) : null}
        </div>
        {block.sources.length > VISIBLE_SOURCES ? (
          <GrowToggle
            className={researchSpacing.sectionInset}
            expanded={showAllSources}
            more={block.sources.length - VISIBLE_SOURCES}
            onToggle={() => setShowAllSources((v) => !v)}
          />
        ) : null}
      </section>

      <p
        className={cn(
          researchSpacing.sectionInset,
          "text-2xs leading-relaxed text-muted-foreground"
        )}
      >
        Matching quotations establish traceability, not truth or source independence. Assess the
        source and its methods yourself.
      </p>
    </section>
  );
}
