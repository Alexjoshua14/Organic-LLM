import { marked, type Tokens } from "marked";
import { createContext, memo, useContext, useMemo } from "react";
import ReactMarkdown, { type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";

import { MermaidDiagram } from "@/components/blog/mermaid-diagram";
import { ErgonAwareLink } from "@/components/chat/ergon-aware-link";
import { withErgonTicketPills } from "@/components/chat/ergon-ticket-pill";
import { CodeBlock, CodeInline } from "@/components/shared/code-block";
import { ThreadReferenceCard } from "@/components/chat/thread-reference/thread-reference-card";
import { parseThreadPointer } from "@/lib/chat/thread-reference";

const InBlockCodeContext = createContext(false);
const InLinkContext = createContext(false);

/** When true (e.g. composer preview), fenced code wraps instead of expanding width / scrolling horizontally. */
const WrapCodeBlocksContext = createContext(false);

type MarkdownElProps = ExtraProps & { children?: React.ReactNode };

function MarkdownLink({ node: _node, ...props }: React.ComponentPropsWithoutRef<"a"> & ExtraProps) {
  return (
    <InLinkContext.Provider value>
      <ErgonAwareLink {...props} />
    </InLinkContext.Provider>
  );
}

function ticketAware(
  Tag: "p" | "strong" | "em" | "li" | "td" | "th" | "blockquote" | "h1" | "h2" | "h3" | "h4"
) {
  return function TicketAwareElement({ node: _node, children, ...props }: MarkdownElProps) {
    const inLink = useContext(InLinkContext);

    return <Tag {...props}>{inLink ? children : withErgonTicketPills(children)}</Tag>;
  };
}

// Only single-line prose and simple ATX headings can skip both Markdown parsers. Start
// with a letter to exclude list markers and rules. Punctuation that can introduce inline
// syntax, escapes, entities or autolinks stays on the full GFM path.
const PLAIN_BLOCK = /^(?:(#{1,4}) )?([\p{L}][\p{L}\p{M}\p{N} ,.!?'’"“”()…–—-]*)\n*$/u;

function plainProse(block: string) {
  const match = PLAIN_BLOCK.exec(block);

  return match && !match[2].endsWith(" ") && !/www\./i.test(block) ? match : null;
}

type MarkdownBlock = { raw: string; list?: Tokens.List };

function parseMarkdownIntoBlocks(markdown: string): MarkdownBlock[] {
  const paragraphs = markdown.split(/\n{2,}/);

  if (paragraphs.every((part) => !part || plainProse(part))) {
    return paragraphs.filter(Boolean).map((raw) => ({ raw }));
  }

  // We only use block boundaries. ReactMarkdown does the inline parsing for blocks on
  // screen. Keep the line-ending normalization that marked.lexer applies before this step.
  const lexer = new marked.Lexer();

  return lexer
    .blockTokens(markdown.replace(/\r\n?/g, "\n"), lexer.tokens)
    .filter((token) => token.type !== "space" && token.type !== "def")
    .map((token) =>
      token.type === "list" ? { raw: token.raw, list: token as Tokens.List } : { raw: token.raw }
    );
}

function CodeBlockWrapper({
  children,
  node,
  ...props
}: React.ComponentPropsWithoutRef<"pre"> & ExtraProps) {
  const wrapCodeBlocks = useContext(WrapCodeBlocksContext);
  // mdast-util-to-hast keeps the fence's info string on the inner code node.
  const code = node?.children[0];
  const meta = code?.type === "element" ? code.data?.meta : undefined;
  const filename =
    typeof meta === "string" ? /^filename=(?:"([^"]+)"|([^\s"']+))(?=\s|$)/.exec(meta) : null;

  return (
    <InBlockCodeContext.Provider value={true}>
      <CodeBlock wrap={wrapCodeBlocks} filename={filename?.[1] ?? filename?.[2]} {...props}>
        {children}
      </CodeBlock>
    </InBlockCodeContext.Provider>
  );
}

function InlineCode({ className, ...props }: React.ComponentPropsWithoutRef<"code">) {
  const inBlockCode = useContext(InBlockCodeContext);
  const wrapCodeBlocks = useContext(WrapCodeBlocksContext);
  const raw = (props.children ?? "").toString();
  const language =
    typeof className === "string" && className.includes("language-")
      ? className.split("language-")[1]?.split(" ")[0]
      : undefined;

  if (inBlockCode && language === "mermaid") {
    return <MermaidDiagram code={raw} expandOnDoubleClick />;
  }

  return (
    <CodeInline className={className} inBlockCode={inBlockCode} wrap={wrapCodeBlocks} {...props} />
  );
}

/** Chat's `pre`/`code` renderers; gen-ui markdown reuses them so code looks the same in cards. */
export const chatMarkdownCodeComponents = {
  pre: CodeBlockWrapper,
  code: InlineCode,
};

/** Ticket pills in prose and Ergon issue links; `code`, `pre` and other links stay plain. */
const markdownComponents = {
  ...chatMarkdownCodeComponents,
  a: MarkdownLink,
  p: ticketAware("p"),
  strong: ticketAware("strong"),
  em: ticketAware("em"),
  li: ticketAware("li"),
  td: ticketAware("td"),
  th: ticketAware("th"),
  blockquote: ticketAware("blockquote"),
  h1: ticketAware("h1"),
  h2: ticketAware("h2"),
  h3: ticketAware("h3"),
  h4: ticketAware("h4"),
};

const proseTags = [
  markdownComponents.p,
  markdownComponents.h1,
  markdownComponents.h2,
  markdownComponents.h3,
  markdownComponents.h4,
];

// A whole list is one block, even in a six-line preview. Reuse the block lexer's
// boundaries only when every item is plain prose. Keep GFM's loose-list paragraphs,
// line breaks and ordered start, and use the same ticket-aware elements as rich lists.
function plainList(list: Tokens.List) {
  const { li: Item, p: Paragraph } = markdownComponents;
  const children: React.ReactNode[] = ["\n"];

  for (const item of list.items) {
    if (item.task || item.tokens.length !== 1 || item.tokens[0].type !== "text") return null;
    const match = plainProse(item.text);

    if (!match || match[1]) return null;
    const text = match[2];

    children.push(
      <Item key={children.length}>
        {list.loose ? (
          <>
            {"\n"}
            <Paragraph>{text}</Paragraph>
            {"\n"}
          </>
        ) : (
          text
        )}
      </Item>,
      "\n"
    );
  }
  const start = typeof list.start === "number" && list.start !== 1 ? list.start : undefined;

  return list.ordered ? <ol start={start}>{children}</ol> : <ul>{children}</ul>;
}

const MemoizedMarkdownBlock = memo(
  ({ raw: content, list }: MarkdownBlock) => {
    const plain = plainProse(content);

    if (plain) {
      const Tag = proseTags[plain[1]?.length ?? 0];

      return <Tag>{plain[2]}</Tag>;
    }

    const items = list && plainList(list);

    if (items) return items;

    return (
      <ReactMarkdown components={markdownComponents} remarkPlugins={[remarkGfm]}>
        {content}
      </ReactMarkdown>
    );
  },
  (prev, next) => prev.raw === next.raw
);

MemoizedMarkdownBlock.displayName = "MemoizedMarkdownBlock";

export type ChatMessageMarkdownProps = {
  content: string;
  id: string;
  /** A line-clamped preview only needs this many complete blocks. Never split a link or fence. */
  maxBlocks?: number;
  /** Fenced code wraps within the container (e.g. narrow composer preview). */
  wrapCodeBlocks?: boolean;
};

export const ChatMessageMarkdown = memo(
  ({ content, id, maxBlocks, wrapCodeBlocks = false }: ChatMessageMarkdownProps) => {
    const blocks = useMemo(() => parseMarkdownIntoBlocks(content), [content]);
    const visible = maxBlocks === undefined ? blocks : blocks.slice(0, maxBlocks);

    return (
      <WrapCodeBlocksContext.Provider value={wrapCodeBlocks}>
        {visible.map((block, index) => {
          // Whole marker blocks only: fenced/inline code and ordinary UUID prose stay literal.
          const threadId = block.raw.trim().startsWith("[thread:")
            ? parseThreadPointer(block.raw)
            : null;

          return threadId ? (
            <div key={`${id}-block_${index}`} className="my-2">
              <ThreadReferenceCard id={threadId} />
            </div>
          ) : (
            <MemoizedMarkdownBlock key={`${id}-block_${index}`} {...block} />
          );
        })}
      </WrapCodeBlocksContext.Provider>
    );
  },
  (prev, next) =>
    prev.content === next.content &&
    prev.id === next.id &&
    prev.maxBlocks === next.maxBlocks &&
    prev.wrapCodeBlocks === next.wrapCodeBlocks
);

ChatMessageMarkdown.displayName = "ChatMessageMarkdown";
