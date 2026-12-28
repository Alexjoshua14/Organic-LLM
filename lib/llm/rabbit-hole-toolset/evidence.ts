import type { RabbitHoleNode } from "@/lib/schemas/rabbitHoleSchemas";

import { articleHtmlToText } from "./shape";

function sourceHref(value: string): string | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);

  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
    ? url.href
    : null;
}

export function shapeNodeSources(node: RabbitHoleNode, sourceId?: string) {
  return (node.sources ?? []).flatMap((source) => {
    if (sourceId !== undefined && source.id !== sourceId) return [];
    const url = sourceHref(source.url);

    if (!url) return [];

    return [
      {
        sourceId: source.id,
        title: source.title,
        url,
        snippet: source.snippet ?? null,
        author: source.author ?? null,
        publishedDate: source.publishedDate ?? null,
        capturedPassages: (source.highlights ?? []).filter((quote) => quote.trim()),
      },
    ];
  });
}

/** Read anchors from sanitized article HTML. A source listed on the node alone is not a section citation. */
function articleLinks(html: string): string[] {
  const anchors = html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi);
  const urls = Array.from(anchors, (anchor) =>
    sourceHref((anchor[1] ?? anchor[2] ?? "").replace(/&amp;/gi, "&"))
  );

  return [...new Set(urls.filter((url): url is string => url !== null))];
}

function normalizedQuote(quote: string): string {
  return quote.replace(/\s+/g, " ").trim();
}

export function sectionSourceLinks(html: string, node: RabbitHoleNode) {
  const citations = articleLinks(html);
  const sources = shapeNodeSources(node);
  const quotesByUrl = new Map<string, Set<string>>();

  // Only associate an excerpt when it appears in a blockquote that links to the same source.
  // Ordinary article prose and bare links remain article content, even if words overlap.
  for (const block of html.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi)) {
    const quote = normalizedQuote(
      articleHtmlToText(block[1]!.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, ""))
    );

    for (const url of articleLinks(block[1]!)) {
      const quotes = quotesByUrl.get(url) ?? new Set<string>();

      quotes.add(quote);
      quotesByUrl.set(url, quotes);
    }
  }

  return citations.map((url) => {
    const source = sources.find((item) => item.url === url);
    const quotes = quotesByUrl.get(url);

    return {
      url,
      sourceId: source?.sourceId ?? null,
      title: source?.title ?? url,
      capturedPassages:
        source?.capturedPassages.filter((quote) => quotes?.has(normalizedQuote(quote))) ?? [],
    };
  });
}
