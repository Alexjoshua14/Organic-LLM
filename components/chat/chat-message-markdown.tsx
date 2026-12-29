import { marked } from "marked";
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

function parseMarkdownIntoBlocks(markdown: string): string[] {
  const tokens = marked.lexer(markdown);

  return tokens.map((token) => token.raw);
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

const MemoizedMarkdownBlock = memo(
  ({ content }: { content: string }) => {
    return (
      <ReactMarkdown components={markdownComponents} remarkPlugins={[remarkGfm]}>
        {content}
      </ReactMarkdown>
    );
  },
  (prevProps, nextProps) => {
    if (prevProps.content !== nextProps.content) return false;

    return true;
  }
);

MemoizedMarkdownBlock.displayName = "MemoizedMarkdownBlock";

export type ChatMessageMarkdownProps = {
  content: string;
  id: string;
  /** Fenced code wraps within the container (e.g. narrow composer preview). */
  wrapCodeBlocks?: boolean;
};

export const ChatMessageMarkdown = memo(
  ({ content, id, wrapCodeBlocks = false }: ChatMessageMarkdownProps) => {
    const blocks = useMemo(() => parseMarkdownIntoBlocks(content), [content]);

    return (
      <WrapCodeBlocksContext.Provider value={wrapCodeBlocks}>
        {blocks.map((block, index) => {
          // Whole marker blocks only: fenced/inline code and ordinary UUID prose stay literal.
          const threadId = block.trim().startsWith("[thread:") ? parseThreadPointer(block) : null;

          return threadId ? (
            <div key={`${id}-block_${index}`} className="my-2">
              <ThreadReferenceCard id={threadId} />
            </div>
          ) : (
            <MemoizedMarkdownBlock key={`${id}-block_${index}`} content={block} />
          );
        })}
      </WrapCodeBlocksContext.Provider>
    );
  },
  (prev, next) =>
    prev.content === next.content &&
    prev.id === next.id &&
    prev.wrapCodeBlocks === next.wrapCodeBlocks
);

ChatMessageMarkdown.displayName = "ChatMessageMarkdown";
