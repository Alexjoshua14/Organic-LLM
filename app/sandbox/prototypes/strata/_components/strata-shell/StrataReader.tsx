"use client";

import type { ReactNode } from "react";

import { memo, useMemo } from "react";
import { BookOpenText, Copy, Download, Ellipsis, FilePlus2, PencilLine } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";

import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { countStrataWords } from "@/lib/strata/text-sources";

const Markdown = memo(function Markdown({ markdown }: { markdown: string }) {
  return (
    <article className="prose prose-neutral mx-auto w-full max-w-prose break-words py-inset-lg leading-relaxed text-foreground select-text dark:prose-invert prose-headings:font-commissioner prose-headings:font-medium prose-headings:tracking-tight prose-h1:text-2xl prose-h2:text-xl @lg/reader:prose-h1:text-3xl @lg/reader:prose-h2:text-2xl prose-a:break-all prose-pre:overflow-auto prose-table:block prose-table:overflow-auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </article>
  );
});

function download(markdown: string, label: string) {
  const href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");

  link.href = href;
  link.download = `strata-${label.toLowerCase().replaceAll(" ", "-")}.md`;
  link.click();
  URL.revokeObjectURL(href);
}

export const StrataReader = memo(function StrataReader({
  label,
  markdown,
  empty,
  onAddSources,
  pageTitle,
  hideLabel,
  onEdit,
  action,
  children,
}: {
  label: string;
  markdown: string;
  empty: ReactNode;
  onAddSources?: () => void;
  pageTitle?: string;
  /** The selected tab already identifies the section. */
  hideLabel?: boolean;
  onEdit?: () => void;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const count = useMemo(() => countStrataWords(markdown), [markdown]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      toast.success("Copied Markdown");
    } catch {
      toast.error("Clipboard unavailable. Select the text or download a copy.");
    }
  };

  return (
    <section
      aria-label={label}
      className={cn(
        glass({ opaque: true }),
        "@container/reader flex min-h-0 min-w-0 flex-1 flex-col rounded-3xl p-inset-md @lg:p-inset-lg"
      )}
    >
      {(!hideLabel || count > 0) && (
        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center justify-between gap-inline-sm border-b border-border/40 pb-inset-sm",
            pageTitle && "pr-11"
          )}
        >
          <div className="flex min-h-11 min-w-0 flex-1 items-center gap-inline-md pl-inset-sm text-sm">
            {!hideLabel && (
              <h2
                className={cn(
                  "font-medium",
                  pageTitle && "line-clamp-2 wrap-anywhere @sm/reader:text-lg"
                )}
                title={pageTitle}
              >
                {pageTitle ?? label}
              </h2>
            )}
            {!pageTitle && count > 0 && (
              <span className="hidden font-normal text-muted-foreground @lg/reader:inline">
                {count.toLocaleString()} words · {Math.ceil(count / 220)} min read
              </span>
            )}
          </div>
          {(count > 0 || onEdit) && (
            <div className="flex items-center gap-inline-sm">
              {onAddSources && (
                <Button
                  variant="ghost"
                  className="min-h-11 rounded-full"
                  aria-label="Add sources"
                  title="Add sources"
                  onClick={onAddSources}
                >
                  <FilePlus2 aria-hidden />
                  <span className="hidden @2xl/reader:inline">Add sources</span>
                </Button>
              )}
              {action}
              {pageTitle && count > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 rounded-full @sm/reader:hidden"
                      aria-label="Section actions"
                      title="Section actions"
                    >
                      <Ellipsis aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem className="min-h-11" onSelect={() => void copy()}>
                      <Copy aria-hidden /> Copy Markdown
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="min-h-11"
                      onSelect={() => download(markdown, label)}
                    >
                      <Download aria-hidden /> Download Markdown
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {count > 0 && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(
                      "size-11 rounded-full",
                      pageTitle && "hidden @sm/reader:inline-flex"
                    )}
                    aria-label="Copy Markdown"
                    title="Copy Markdown"
                    onClick={() => void copy()}
                  >
                    <Copy aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(
                      "size-11 rounded-full",
                      pageTitle && "hidden @sm/reader:inline-flex"
                    )}
                    aria-label="Download Markdown"
                    title="Download Markdown"
                    onClick={() => download(markdown, label)}
                  >
                    <Download aria-hidden />
                  </Button>
                </>
              )}
              {onEdit && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 rounded-full"
                  aria-label="Open editor"
                  title="Open editor"
                  onClick={onEdit}
                >
                  <PencilLine aria-hidden />
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain px-inset-sm @lg/reader:px-inset-xl">
        {count ? (
          <>
            {children}
            <Markdown markdown={markdown} />
          </>
        ) : (
          <div className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-stack-lg py-inset-lg text-center text-sm leading-relaxed text-muted-foreground">
            <BookOpenText className="size-7" aria-hidden />
            <p>{empty}</p>
            {onAddSources && (
              <Button variant="outline" className="min-h-11 rounded-full" onClick={onAddSources}>
                <FilePlus2 aria-hidden />
                Add sources
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
});
