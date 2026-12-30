"use client";

import type { RabbitHoleSource } from "@/lib/schemas/rabbitHoleSchemas";

import dynamic from "next/dynamic";
import { Layers } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { motion } from "framer-motion";

import { RabbitHoleTTSButton } from "./RabbitHoleTTSButton";

import { Button } from "@/components/third-party/ui/button";
import { useGatewayVisibility } from "@/hooks/use-gateway-visibility";
import { CodeBlock } from "@/components/shared/code-block";
import { cn } from "@/lib/utils";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import {
  title as titleToken,
  layout,
  heroSpacing,
  sectionLabel,
  card,
  takeaway,
  articleContent,
  articleContentClasses,
} from "@/lib/rabbit-holes/designTokens";
import { reSanitizeArticleHtmlInBrowser } from "@/lib/html/sanitize-browser";

const CaptureDialog = dynamic(() =>
  import("@/components/strata/work/CaptureDialog").then((m) => m.CaptureDialog)
);

interface RabbitHoleArticleProps {
  sessionId?: string;
  sources?: RabbitHoleSource[];
  title: string;
  takeaways: string[];
  activeTakeawayIndex?: number | null;
  articleHtml: string;
  nodeId: string;
  onBranchClick: (branchId: string) => void;
  onActiveSectionChange?: (index: number | null) => void;
  /** Mobile Safari: tighter type scale and spacing */
  compact?: boolean;
}

export function RabbitHoleArticle({
  sessionId,
  sources,
  title,
  takeaways,
  activeTakeawayIndex,
  articleHtml,
  nodeId,
  onBranchClick,
  onActiveSectionChange,
  compact = false,
}: RabbitHoleArticleProps) {
  const { visible: canUseStrata } = useGatewayVisibility();
  const [excerpt, setExcerpt] = useState<string>();
  const articleRef = useRef<HTMLDivElement>(null);
  // Re-sanitized in the browser at the innerHTML sink. A pass-through during SSR,
  // where articleHtml has already been through the same policy server-side
  // (lib/html/sanitize.ts) or is the sandbox demo's static fixture — see
  // reSanitizeArticleHtmlInBrowser for why the server build is not used here.
  const sanitizedArticleHtml = useMemo(
    () => reSanitizeArticleHtmlInBrowser(articleHtml),
    [articleHtml]
  );
  const [articleText, setArticleText] = useState("");
  const [takeawaysOpen, setTakeawaysOpen] = useState(true);

  const isStubTakeaways =
    takeaways.length >= 3 &&
    takeaways[0] === "Generating…" &&
    takeaways[1] === "…" &&
    takeaways[2] === "…";
  const showTakeaways = !isStubTakeaways;

  useEffect(() => {
    if (typeof window !== "undefined" && articleRef.current) {
      const text = articleRef.current.textContent || articleRef.current.innerText || "";

      setArticleText(text);
    } else {
      const text = articleHtml
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      setArticleText(text);
    }
  }, [articleHtml]);

  useEffect(() => {
    const article = articleRef.current;

    if (!article) return;

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const branchElement = target.closest("[data-branch-id]") as HTMLElement;

      if (branchElement) {
        const branchId = branchElement.getAttribute("data-branch-id");

        if (branchId) {
          e.preventDefault();
          onBranchClick(branchId);
        }
      }
    };

    article.addEventListener("click", handleClick);

    return () => {
      article.removeEventListener("click", handleClick);
    };
  }, [articleHtml, onBranchClick]);

  useEffect(() => {
    const article = articleRef.current;

    if (!article || !onActiveSectionChange) return;

    const sections = article.querySelectorAll("h2[id^='takeaway-']");

    if (sections.length === 0) return;

    const observerOptions = {
      rootMargin: "-20% 0px -60% 0px",
      threshold: 0,
    };

    const observers: IntersectionObserver[] = [];

    sections.forEach((section, index) => {
      const idx = index;
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            onActiveSectionChange(idx);
          }
        });
      }, observerOptions);

      observer.observe(section);
      observers.push(observer);
    });

    return () => {
      observers.forEach((observer) => observer.disconnect());
    };
  }, [articleHtml, onActiveSectionChange]);

  useEffect(() => {
    const article = articleRef.current;

    if (!article) return;

    const sections = article.querySelectorAll("h2[id^='takeaway-']");
    const margin = compact
      ? articleContent.scrollMarginTop.compact
      : articleContent.scrollMarginTop.desktop;

    sections.forEach((section) => {
      (section as HTMLElement).style.scrollMarginTop = margin;
    });
  }, [articleHtml, compact]);

  /** Upgrade raw `<pre>` from LLM HTML to the same CodeBlock UI as Chat (before paint). */
  useLayoutEffect(() => {
    const article = articleRef.current;

    if (!article) return;

    const entries: Array<{
      root: Root;
      mountHost: HTMLDivElement;
      parent: HTMLElement;
      preSnapshot: string;
    }> = [];
    const pres = Array.from(article.querySelectorAll("pre"));

    pres.forEach((pre) => {
      const parent = pre.parentElement;

      if (!parent) return;

      const preSnapshot = pre.outerHTML;
      const innerCode = pre.querySelector("code");
      const codeClass = innerCode?.getAttribute("class") ?? "";
      const text = innerCode?.textContent ?? pre.textContent ?? "";
      const mountHost = document.createElement("div");

      mountHost.className = "rh-article-codeblock-root mb-4 max-w-full min-w-0 last:mb-0";

      parent.replaceChild(mountHost, pre);

      const root = createRoot(mountHost);

      entries.push({ root, mountHost, parent, preSnapshot });
      root.render(
        <CodeBlock containerClassName="w-full min-w-0">
          <code className={codeClass || undefined}>{text}</code>
        </CodeBlock>
      );
    });

    return () => {
      const toTeardown = entries;

      queueMicrotask(() => {
        toTeardown.forEach(({ root, mountHost, parent, preSnapshot }) => {
          try {
            root.unmount();
          } catch {
            /* ignore */
          }
          if (!mountHost.isConnected) return;
          const wrap = document.createElement("div");

          wrap.innerHTML = preSnapshot;
          const restored = wrap.firstElementChild;

          if (restored) {
            parent.replaceChild(restored, mountHost);
          }
        });
      });
    };
  }, [articleHtml]);

  return (
    <motion.div
      key={articleHtml}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "mx-auto",
        compact ? layout.articleMaxWidth.compact : layout.articleMaxWidth.desktop
      )}
      exit={{ opacity: 0, y: -20 }}
      initial={{ opacity: 0, y: 20 }}
      transition={{ duration: 0.4, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <div className={cn("snap-start scroll-mt-2 min-h-0", heroSpacing.titleBlock)}>
        <h1 className={cn(titleToken.base, compact ? titleToken.compact : titleToken.desktop)}>
          {title}
        </h1>
      </div>
      <div
        className={cn(
          "snap-start scroll-mt-2 min-h-0",
          layout.ttsMaxWidth,
          compact ? heroSpacing.ttsBlock.compact : heroSpacing.ttsBlock.desktop
        )}
      >
        <RabbitHoleTTSButton nodeId={nodeId} text={articleText} />
        {sessionId && canUseStrata && articleText && (
          <Button
            type="button"
            variant="ghost"
            className="mt-stack-sm min-h-11 rounded-full"
            onClick={() => setExcerpt(articleRef.current?.innerText || articleText)}
          >
            <Layers aria-hidden />
            Bring to Strata
          </Button>
        )}
        {sessionId && canUseStrata && excerpt && (
          <CaptureDialog
            input={{
              origin: { kind: "rabbit", sessionId, nodeId },
              title,
              text: excerpt,
              links: sources ?? [],
            }}
            onClose={() => setExcerpt(undefined)}
          />
        )}
      </div>

      {showTakeaways && (
        <Collapsible
          className={cn(
            "snap-start scroll-mt-2",
            card,
            compact ? heroSpacing.takeawaysBlock.compact : heroSpacing.takeawaysBlock.desktop
          )}
          open={takeawaysOpen}
          onOpenChange={setTakeawaysOpen}
        >
          <CollapsibleTrigger
            className={cn(
              "group flex w-full cursor-pointer items-center justify-between text-left",
              compact ? takeaway.padding.compact : takeaway.padding.desktop
            )}
          >
            <h3 className={sectionLabel}>Key Takeaways</h3>
            <span className="text-muted-foreground text-xl group-hover:text-foreground group-hover:scale-110 transition-all duration-400">
              {takeawaysOpen ? "−" : "+"}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div
              className={compact ? takeaway.innerPadding.compact : takeaway.innerPadding.desktop}
            >
              <ul className={compact ? takeaway.listGap.compact : takeaway.listGap.desktop}>
                {takeaways.map((tw, index) => {
                  const isActive = activeTakeawayIndex === index;

                  return (
                    <motion.li
                      key={index}
                      animate={{ opacity: 1, x: 0 }}
                      className={cn(
                        takeaway.item.base,
                        compact ? takeaway.item.size.compact : takeaway.item.size.desktop,
                        isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                      )}
                      initial={{ opacity: 0, x: -8 }}
                      transition={{ duration: 0.25, delay: index * 0.05 }}
                      viewport={{ once: true }}
                      whileHover={{ x: 2 }}
                      onClick={() => {
                        const section = document.getElementById(`takeaway-${index}`);

                        if (section) {
                          section.scrollIntoView({ behavior: "smooth", block: "start" });
                        }
                      }}
                    >
                      <span
                        className={cn(
                          takeaway.bullet,
                          isActive ? "text-foreground" : "text-muted-foreground"
                        )}
                      >
                        •
                      </span>
                      <span className="flex-1">{tw}</span>
                    </motion.li>
                  );
                })}
              </ul>
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}

      <div
        dangerouslySetInnerHTML={{ __html: sanitizedArticleHtml }}
        ref={articleRef}
        className={cn(...articleContentClasses(compact))}
      />
    </motion.div>
  );
}
