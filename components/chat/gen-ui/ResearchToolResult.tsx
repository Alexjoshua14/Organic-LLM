"use client";

import { useState } from "react";
import { z } from "zod";

import { GenUIRenderer } from "./GenUIRenderer";
import { GrowToggle } from "./GrowToggle";
import { GEN_UI_FOCUS } from "./interaction";
import { ResearchClaimCard, ResearchSourceCard } from "./blocks/ResearchReport";

import {
  ResearchClaimViewSchema,
  ResearchSourceSummarySchema,
  RESEARCH_ISSUE_LABELS,
  RESEARCH_ISSUES,
} from "@/lib/schemas/gen-ui/research-report";
import { assertSafePublicHttpsUrl } from "@/lib/security/external-content/safe-url";
import { cn } from "@/lib/utils";

const ResultSchema = z.object({
  error: z.string().optional(),
  block: z.unknown().optional(),
  threadId: z.string().optional(),
  saved: z.boolean().optional(),
  cache: z
    .object({ hits: z.number().int().nonnegative(), providerCalls: z.number().int().nonnegative() })
    .optional(),
  annotations: z
    .array(
      z.object({
        sourceId: z.string(),
        reused: z.boolean(),
        synopsis: z.string().max(1_200).optional(),
        takeaways: z.array(z.string().max(500)).max(5).optional(),
        generatedAt: z.string().optional(),
      })
    )
    .max(8)
    .optional(),
  sources: z.array(z.unknown()).max(60).optional(),
  claim: ResearchClaimViewSchema.optional(),
  untrustedLinks: z
    .array(
      z.object({
        url: z.string(),
        title: z.string().optional(),
        description: z.string().optional(),
      })
    )
    .max(30)
    .optional(),
  untrustedStructuredData: z.unknown().optional(),
  untrustedText: z.string().optional(),
  claims: z
    .array(
      z.object({
        id: z.string(),
        statement: z.string(),
        assessment: z.string(),
        issues: z.array(z.enum(RESEARCH_ISSUES)),
      })
    )
    .max(10)
    .optional(),
  exa: z.boolean().optional(),
  firecrawl: z.boolean().optional(),
  docling: z.boolean().optional(),
  evidenceStorage: z.boolean().optional(),
  status: z.string().optional(),
  jobId: z.string().optional(),
  cancelled: z.boolean().optional(),
  completed: z.number().optional(),
  total: z.number().optional(),
  nextOffset: z.number().nullable().optional(),
  totalClaims: z.number().optional(),
});
const PreviewSchema = z
  .object({ url: z.string(), title: z.string().optional(), untrustedText: z.string().optional() })
  .passthrough();
const labels: Record<string, string> = {
  research_capabilities: "Research access",
  research_search: "Sources found",
  research_read: "Pages read",
  research_scrape: "Page captured",
  research_map: "Site pages",
  research_crawl: "Site crawl",
  research_parse_document: "Document parsed",
  research_source: "Captured text",
  research_record_claim: "Finding recorded",
  research_audit: "Evidence review",
  research_annotations: "Saved source notes",
};

export function ResearchToolResult({
  toolName,
  output,
  threadId,
}: {
  toolName: string;
  output: unknown;
  threadId?: string;
}) {
  const parsed = ResultSchema.safeParse(output);
  const [open, setOpen] = useState(false);
  const [showFields, setShowFields] = useState(false);

  if (!parsed.success)
    return (
      <p className="text-xs text-muted-foreground">Research details could not be displayed.</p>
    );
  const result = parsed.data;

  if (result.block) return <GenUIRenderer data={result.block} />;

  return (
    <section className="not-prose rounded-xl border border-border/40 bg-background-tertiary/20">
      {/* The whole header row toggles; the trailing word says what it does (no chevron), and the
          detail continues inside the same card. */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          GEN_UI_FOCUS,
          "flex min-h-11 w-full items-center justify-between gap-inline-sm rounded-xl p-inset-md text-left text-xs font-medium text-foreground"
        )}
      >
        <span>
          {labels[toolName] ?? "Research"}
          {toolName === "research_audit" && result.claims
            ? ` · ${result.claims.length}`
            : result.sources
              ? ` · ${result.sources.length}`
              : ""}
          {result.error ? " · Needs attention" : ""}
        </span>{" "}
        <span className="shrink-0 text-2xs text-muted-foreground">{open ? "Hide" : "Details"}</span>
      </button>
      {open ? (
        <div className="space-y-stack-md px-inset-md pb-inset-md">
          {result.cache && result.cache.hits > 0 ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Reused {result.cache.hits} saved {result.cache.hits === 1 ? "source" : "sources"}.
              Original capture dates appear below.
            </p>
          ) : null}
          {result.annotations?.map((annotation) => (
            <div key={annotation.sourceId} className="space-y-stack-sm">
              <p className="break-all font-mono text-2xs text-muted-foreground">
                {annotation.sourceId}
              </p>
              {annotation.reused ? (
                <>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {annotation.synopsis}
                  </p>
                  {annotation.takeaways?.length ? (
                    <ul className="list-disc space-y-stack-xs pl-inset-lg text-xs leading-relaxed text-muted-foreground">
                      {annotation.takeaways.map((text, index) => (
                        <li key={index}>{text}</li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="text-2xs text-muted-foreground">
                    Saved notes
                    {annotation.generatedAt
                      ? ` · ${new Date(annotation.generatedAt).toLocaleString()}`
                      : ""}
                  </p>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No reusable notes for this source and assignment.
                </p>
              )}
            </div>
          ))}
          {result.error ? (
            <p role="status" className="text-xs leading-relaxed text-muted-foreground">
              {result.saved === false
                ? "These results could not be saved to the evidence library. You can still inspect them here."
                : result.error}
            </p>
          ) : null}
          {result.exa !== undefined ? (
            <ul className="space-y-stack-sm text-xs text-muted-foreground">
              {(
                [
                  ["Exa", result.exa],
                  ["Firecrawl", result.firecrawl],
                  ["Docling", result.docling],
                  ["Evidence library", result.evidenceStorage],
                ] as const
              ).map(([name, available]) => (
                <li key={name} className="flex justify-between gap-inline-sm">
                  <span>{name}</span>
                  <span className={available ? "text-foreground" : "text-muted-foreground"}>
                    {available
                      ? name === "Evidence library"
                        ? "Available"
                        : "Configured"
                      : "Unavailable"}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {result.sources?.slice(0, 10).map((raw, index) => {
            const preview = PreviewSchema.safeParse(raw);

            if (!preview.success || !assertSafePublicHttpsUrl(preview.data.url).ok) return null;
            const source = ResearchSourceSummarySchema.safeParse({
              ...preview.data,
              preview: (preview.data.untrustedText ?? "").slice(0, 1_200),
              synopsis: "",
              takeaways: [],
            });

            if (source.success)
              return (
                <ResearchSourceCard
                  key={`${source.data.id}-${index}`}
                  source={source.data}
                  threadId={threadId ?? result.threadId}
                  index={index}
                />
              );

            return (
              <div key={index} className="space-y-stack-sm">
                <a
                  href={preview.data.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-words text-sm font-medium underline underline-offset-2"
                >
                  {preview.data.title || preview.data.url}
                </a>
                {preview.data.untrustedText ? (
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
                    {preview.data.untrustedText.slice(0, 1_200)}
                  </p>
                ) : null}
              </div>
            );
          })}
          {result.untrustedLinks ? (
            <ul className="space-y-stack-sm">
              {result.untrustedLinks
                .filter((link) => assertSafePublicHttpsUrl(link.url).ok)
                .map((link, index) => (
                  <li key={index} className="space-y-stack-xs">
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-words text-sm font-medium underline underline-offset-2"
                    >
                      {link.title || new URL(link.url).hostname}
                    </a>
                    {link.description ? (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {link.description}
                      </p>
                    ) : null}
                  </li>
                ))}
            </ul>
          ) : null}
          {result.untrustedStructuredData != null ? (
            <section aria-label="Extracted fields">
              {showFields ? (
                <>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs">
                    {JSON.stringify(result.untrustedStructuredData, null, 2).slice(0, 12_000)}
                  </pre>
                  <p className="text-2xs text-muted-foreground">
                    Extracted values need checking against the captured source.
                  </p>
                </>
              ) : null}
              <GrowToggle
                expanded={showFields}
                label="Show extracted fields"
                onToggle={() => setShowFields((v) => !v)}
              />
            </section>
          ) : null}
          {result.untrustedText ? (
            <textarea
              className="max-h-96 w-full resize-y overflow-y-auto rounded-lg border border-border/40 bg-background/40 p-inset-md font-sans text-sm leading-relaxed text-foreground/85 focus-visible:outline focus-visible:outline-accent"
              readOnly
              rows={10}
              value={result.untrustedText}
              aria-label="Captured source text"
            />
          ) : null}
          {result.claim ? <ResearchClaimCard claim={result.claim} /> : null}
          {result.claims ? (
            <div className="space-y-stack-md">
              {result.claims.map((claim) => (
                <div key={claim.id} className="space-y-stack-xs">
                  <p className="text-sm font-medium leading-relaxed">{claim.statement}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {claim.issues.length
                      ? claim.issues.map((issue) => RESEARCH_ISSUE_LABELS[issue]).join(" · ")
                      : "Quotes match captured sources"}
                  </p>
                  {claim.assessment ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {claim.assessment}
                    </p>
                  ) : null}
                </div>
              ))}
              <p className="text-2xs leading-relaxed text-muted-foreground">
                Reviewed {result.claims.length} of {result.totalClaims ?? result.claims.length}{" "}
                findings. Quotation matching does not certify truth.
                {result.nextOffset !== null && result.nextOffset !== undefined
                  ? " More findings remain to review."
                  : ""}
              </p>
            </div>
          ) : null}
          {result.status || result.cancelled ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {result.cancelled ? "Crawl cancelled." : `Crawl ${result.status}.`}
              {result.completed !== undefined
                ? ` ${result.completed}${result.total !== undefined ? ` of ${result.total}` : ""} pages collected.`
                : ""}
              {result.jobId ? (
                <span className="mt-stack-xs block break-all font-mono text-2xs">
                  {result.jobId}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
