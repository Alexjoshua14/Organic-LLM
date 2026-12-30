"use client";

/**
 * RabbitHoleShell — Main explorer UI for Rabbit Hole sessions.
 *
 * Renders a three-column layout: path rail (left), article/source view (center),
 * and sources + branch suggestions (right). Handles loading a past session from
 * the browse page via URL search param (?sessionId=) or context, and coordinates
 * navigation, source analysis, and prompt bar with the useRabbitHoles hook.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bug,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { Button } from "@heroui/button";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import { glass } from "../design-system/primitives";
import { useSidebar } from "../third-party/ui/sidebar";

import {
  resolveRabbitHoleCenterView,
  type CenterViewState,
} from "@/lib/rabbit-holes/centerViewState";
import Page from "@/components/layout/page";
import { RABBIT_HOLE_OPEN_NODE_EVENT } from "@/components/chat/organic-tool-call-presence";
import { useVoiceScreenContext } from "@/hooks/use-voice-screen-context";
import { RabbitHolePathRail } from "@/app/rabbitholes/_components/RabbitHolePathRail";
import { RabbitHoleArticle } from "@/app/rabbitholes/_components/RabbitHoleArticle";
import { RabbitHoleArticleUnavailable } from "@/app/rabbitholes/_components/RabbitHoleArticleUnavailable";
import { RabbitHoleBranchSuggestionsBlock } from "@/app/rabbitholes/_components/RabbitHoleBranchSuggestionsBlock";
import { RabbitHoleSourceList } from "@/app/rabbitholes/_components/RabbitHoleSourceList";
import { RabbitHoleSourceAnalysis } from "@/app/rabbitholes/_components/RabbitHoleSourceAnalysis";
import { RabbitHoleAmbientLayer } from "@/app/rabbitholes/_components/RabbitHoleAmbientLayer";
import { RabbitHoleLoadingState } from "@/app/rabbitholes/_components/RabbitHoleLoadingState";
import { DelayedContent } from "@/app/rabbitholes/_components/DelayedContent";
import { RabbitHolePromptBar } from "@/components/rabbit-holes/RabbitHolePromptBar";
import { RabbitHoleEmptyState } from "@/components/rabbit-holes/main/RabbitHoleEmptyState";
import { RabbitHoleAssistantPanel } from "@/components/rabbit-holes/RabbitHoleAssistantPanel";
import {
  RabbitHoleDesktopChatOpenProvider,
  useRabbitHoleDesktopChatOpen,
} from "@/hooks/use-rabbit-hole-desktop-chat-open";
import { useRabbitHoleChatComposer } from "@/hooks/use-rabbit-hole-chat-composer";
import { RabbitHoleMobileView } from "@/components/rabbit-holes/mobile/RabbitHoleMobileView";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import { useIsMobile } from "@/hooks/use-mobile";
import { createLogger } from "@/lib/logger";
import { RABBIT_HOLE_UNTITLED } from "@/lib/rabbit-holes/constants";
import { layout as layoutTokens, pageHeader } from "@/lib/rabbit-holes/designTokens";
import { useRabbitHoles } from "@/lib/rabbit-holes/useRabbitHoles";
import { cn } from "@/lib/utils";
import { RabbitHoleNode, RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";
import { isEditableEventTarget } from "@/lib/dom/is-editable-event-target";

const logger = createLogger("components/rabbit-holes/RabbitHoleShell");

const chromeMotionTransition = { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] as const };

export function RabbitHoleShell() {
  return (
    <RabbitHoleDesktopChatOpenProvider>
      <RabbitHoleShellInner />
    </RabbitHoleDesktopChatOpenProvider>
  );
}

function RabbitHoleShellInner() {
  // --- Routing & context (for loading a session from browse) ---
  const router = useRouter();
  const searchParams = useSearchParams();

  // --- Session state and actions from useRabbitHoles ---
  const {
    session,
    isGeneratingNode,
    isRetryingArticle,
    generatingNodeId,
    preview,
    error,
    followBranch,
    setActiveNode,
    selectedSourceId,
    sourceAnalysis,
    isAnalyzingSource,
    selectSource,
    clearSourceSelection,
    reset,
    loadExistingSession,
    retryArticle,
    ensureEmptySessionForChat,
  } = useRabbitHoles();

  const [activeTakeawayIndex, setActiveTakeawayIndex] = useState<number | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const {
    open: chatOpen,
    setOpen: setChatOpen,
    toggle: toggleChat,
  } = useRabbitHoleDesktopChatOpen();
  const { open, setOpen } = useSidebar();
  const sidebarOpenBeforeFocusRef = useRef(open);

  useEffect(() => {
    if (!focusMode) {
      sidebarOpenBeforeFocusRef.current = open;
    }
  }, [open, focusMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.shiftKey || !(e.metaKey || e.ctrlKey)) return;
      if (e.key !== "f" && e.key !== "F") return;
      if (e.repeat) return;
      if (isEditableEventTarget(e.target)) return;

      e.preventDefault();
      setFocusMode((wasFocused) => {
        if (!wasFocused) {
          sidebarOpenBeforeFocusRef.current = open;
          setOpen(false);
          setChatOpen(false);

          return true;
        }
        setOpen(sidebarOpenBeforeFocusRef.current);

        return false;
      });
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen, setChatOpen]);

  /** True when we're loading, generating a node, or a specific node is generating (blocks some UI). */
  const isBusy = isGeneratingNode || generatingNodeId != null;

  // --- Load past session when opened from browse ---
  // Prefer URL search param so the ID is available on mount (avoids race with context update).
  const sessionIdToLoad = searchParams.get("sessionId") ?? null;

  useEffect(() => {
    if (!sessionIdToLoad) return;
    const currentId = session?.sessionId ?? null;

    if (currentId === sessionIdToLoad) {
      return;
    }
    clearSourceSelection();
    const controller = new AbortController();

    loadExistingSession(sessionIdToLoad, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.ok) {
        logger.error("RabbitHoleShell", "Failed to load saved session", result.error);
      }
    });

    return () => {
      controller.abort();
    };
  }, [sessionIdToLoad, loadExistingSession, session?.sessionId, clearSourceSelection]);

  // A link from a saved excerpt selects once, after the correct session has loaded.
  // Leaving the URL in place must not undo later navigation within the tree.
  const requestedNode = searchParams.get("nodeId");
  const openedLink = useRef<string | null>(null);

  useEffect(() => {
    if (!requestedNode || !sessionIdToLoad) {
      openedLink.current = null;

      return;
    }
    if (session?.sessionId !== sessionIdToLoad || isBusy) return;
    const link = `${sessionIdToLoad}:${requestedNode}`;

    if (openedLink.current === link) return;
    openedLink.current = link;
    if (!Object.hasOwn(session.nodesById, requestedNode)) {
      toast.error("This branch is unavailable. Your saved excerpt is still in Strata.");

      return;
    }
    clearSourceSelection();
    if (session.activeNodeId !== requestedNode) setActiveNode(requestedNode);
  }, [requestedNode, sessionIdToLoad, session, isBusy, clearSourceSelection, setActiveNode]);

  // --- Error feedback ---
  useEffect(() => {
    if (error) toast.error(error);
  }, [error]);

  // --- Derived: the node currently being viewed (article + sources/branches) ---
  const openingSavedSession = Boolean(sessionIdToLoad && sessionIdToLoad !== session?.sessionId);
  const activeNode =
    !openingSavedSession && session?.activeNodeId
      ? (session.nodesById[session.activeNodeId] ?? null)
      : null;

  // --- Centralized center-column view state (single source of truth for what we show) ---
  const centerViewState = resolveRabbitHoleCenterView({
    loadingPrevious: openingSavedSession && !error,
    isAnalyzingSource: !openingSavedSession && isAnalyzingSource,
    selectedSourceId: openingSavedSession ? null : selectedSourceId,
    hasSourceAnalysis: Boolean(sourceAnalysis),
    activeNode,
    generatingNodeId,
    isBranch: Boolean(activeNode && session?.rootNodeId && activeNode.id !== session.rootNodeId),
  });

  const handleRetryArticle = async () => {
    if (!session || !activeNode || isBusy) return;

    const result = await retryArticle(session.sessionId, activeNode.id);

    if (!result.ok) {
      logger.error("RabbitHoleShell", "Failed to retry article", result.error);
      toast.error("Couldn’t restart the article. Try again.");
    }
  };

  const showSourcesColumn =
    centerViewState.kind === "article_loaded" ||
    ((centerViewState.kind === "generating_new_node" ||
      centerViewState.kind === "article_unavailable") &&
      Boolean(activeNode?.sources?.length));

  // --- Event handlers (thin wrappers around hook actions) ---
  const handleBackToArticle = () => {
    clearSourceSelection();
  };

  const handleReset = () => {
    reset();
  };

  const syncSessionToUrl = useCallback(
    (sessionId: string) => {
      if (sessionIdToLoad === sessionId) return;

      const params = new URLSearchParams(searchParams.toString());

      params.delete("nodeId");
      params.set("sessionId", sessionId);
      router.replace(`?${params.toString()}`);
    },
    [router, searchParams, sessionIdToLoad]
  );

  const handleSessionCreated = useCallback(
    (sessionId: string) => {
      syncSessionToUrl(sessionId);
      setChatOpen(true);
    },
    [setChatOpen, syncSessionToUrl]
  );

  // Ambient awareness: the open node's summary and the graph's branching shape, so a live voice
  // session can follow "this rabbit hole" and "the node I'm on" without being asked anything.
  // `activeNodePending` flips when a fresh branch's article lands, which re-pushes it with content.
  useVoiceScreenContext(
    session?.sessionId
      ? {
          kind: "rabbit-hole",
          id: session.sessionId,
          activeNodeId: session.activeNodeId,
          activeNodePending: activeNode ? !activeNode.articleHtml?.trim() : false,
        }
      : null
  );

  const desktopChat = useRabbitHoleChatComposer({
    sessionId: session?.sessionId ?? null,
    onNavigate: setActiveNode,
    ensureEmptySession: ensureEmptySessionForChat,
    onSessionCreated: handleSessionCreated,
  });

  useEffect(() => {
    const onOpenNode = (event: Event) => {
      const detail = (event as CustomEvent<{ nodeId?: string }>).detail;

      if (detail?.nodeId) {
        setActiveNode(detail.nodeId);
      }
    };

    window.addEventListener(RABBIT_HOLE_OPEN_NODE_EVENT, onOpenNode);

    return () => window.removeEventListener(RABBIT_HOLE_OPEN_NODE_EVENT, onOpenNode);
  }, [setActiveNode]);

  // --- Path navigation (back/forward along session.path) ---
  const getCurrentPathIndex = () => {
    if (!session || !session.activeNodeId) return -1;

    return session.path.findIndex((seg) => seg.nodeId === session.activeNodeId);
  };

  const canGoBack = () => {
    const currentIndex = getCurrentPathIndex();

    return currentIndex > 0;
  };

  const canGoForward = () => {
    if (!session) return false;
    const currentIndex = getCurrentPathIndex();

    return currentIndex >= 0 && currentIndex < session.path.length - 1;
  };

  const handleNavigateBack = () => {
    if (!session || !canGoBack()) return;
    const currentIndex = getCurrentPathIndex();
    const prevNodeId = session.path[currentIndex - 1].nodeId;

    setActiveNode(prevNodeId);
  };

  const handleNavigateForward = () => {
    if (!session || !canGoForward()) return;
    const currentIndex = getCurrentPathIndex();
    const nextNodeId = session.path[currentIndex + 1].nodeId;

    setActiveNode(nextNodeId);
  };

  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <>
        <RabbitHoleMobileView
          activeNode={activeNode}
          activeTakeawayIndex={activeTakeawayIndex}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          centerViewState={centerViewState}
          followBranch={followBranch}
          generatingNodeId={generatingNodeId}
          getCurrentPathIndex={getCurrentPathIndex}
          isBusy={isBusy}
          isRetryingArticle={isRetryingArticle}
          navigateBack={handleNavigateBack}
          navigateForward={handleNavigateForward}
          ensureEmptySession={ensureEmptySessionForChat}
          onSessionCreated={syncSessionToUrl}
          onRetryArticle={handleRetryArticle}
          preview={preview}
          reset={handleReset}
          selectSource={selectSource}
          session={session}
          setActiveNode={setActiveNode}
          setActiveTakeawayIndex={setActiveTakeawayIndex}
          sourceAnalysis={sourceAnalysis}
          clearSourceSelection={handleBackToArticle}
        />
        <RabbitHoleDebugPanel
          activeNode={activeNode}
          centerViewState={centerViewState}
          generatingNodeId={generatingNodeId}
          session={session}
        />
      </>
    );
  }

  const explorerColumns = cn(
    "mx-auto w-full",
    layoutTokens.gridMaxWidth,
    layoutTokens.gridDisplay,
    focusMode ? layoutTokens.gridColsFocus : layoutTokens.gridCols
  );

  // --- Layout: ambient layer + header + main (path rail | article | sources & branches) ---
  return (
    <Page className="block h-dvh min-h-0 w-full max-w-none gap-0 overflow-hidden p-0">
      <div
        className="relative flex h-full min-h-0 flex-col overflow-hidden bg-background"
        data-rabbit-hole-explorer
      >
        <RabbitHoleAmbientLayer />
        <div className="relative z-10 flex h-full min-h-0 flex-col overflow-hidden">
          <header className="px-8 md:px-10 lg:px-12 pt-16 md:pt-8 pb-6 relative z-20 w-full">
            <div className="flex items-center justify-between max-w-7xl mx-auto h-6">
              {!open && (
                <Link
                  className={cn(pageHeader.backLink, "pointer-events-auto")}
                  href="/rabbitholes/browse"
                >
                  ← Back to Browser
                </Link>
              )}
              <h1 className={cn("absolute left-1/2 -translate-x-1/2", pageHeader.text)}>
                <Link href="/rabbitholes/browse">Rabbit Hole Explorer</Link>
              </h1>
              <div className="flex w-24 justify-end">
                {!focusMode && (
                  <button
                    className="text-xs text-muted-foreground hover:text-foreground"
                    type="button"
                    onClick={toggleChat}
                  >
                    {chatOpen ? "Close chat" : "Assistant ⌘⌥B"}
                  </button>
                )}
              </div>
            </div>
          </header>
          {/* Dev-only collapsible debug panel — remove this block when done developing */}
          <RabbitHoleDebugPanel
            activeNode={activeNode}
            centerViewState={centerViewState}
            generatingNodeId={generatingNodeId}
            session={session}
          />

          <main className="flex min-h-0 flex-1 flex-col">
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain px-8 pt-8 lg:px-12",
                layoutTokens.gridContainer
              )}
            >
              <div className={cn("flex shrink-0 flex-col gap-12", explorerColumns)}>
                {/* ── Left column: Exploration Path ── */}
                <AnimatePresence initial={false} mode="popLayout">
                  {!focusMode && (
                    <motion.aside
                      key="rabbit-hole-path-rail"
                      animate={{ opacity: 1, x: 0 }}
                      className={layoutTokens.gridColStart1}
                      exit={{ opacity: 0, x: -32 }}
                      initial={{ opacity: 0, x: -32 }}
                      transition={chromeMotionTransition}
                    >
                      <RabbitHolePathRail
                        activeNodeId={session?.activeNodeId ?? null}
                        generatingNodeId={generatingNodeId}
                        session={session}
                        onNewRabbitHole={handleReset}
                        onNodeClick={setActiveNode}
                      />
                    </motion.aside>
                  )}
                </AnimatePresence>

                {/* ── Center column: Article ── */}
                <section
                  className={cn(
                    "min-w-0 w-full",
                    focusMode ? layoutTokens.gridColSpan1 : layoutTokens.gridColStart2
                  )}
                >
                  {session &&
                    session.path.length > 1 &&
                    centerViewState.kind === "article_loaded" && (
                      <div className="flex items-center justify-between mb-6 shrink-0 px-4">
                        <Button
                          isIconOnly
                          className={cn(
                            "text-muted-foreground",
                            "hover:text-foreground",
                            "disabled:opacity-30 disabled:cursor-not-allowed"
                          )}
                          isDisabled={!canGoBack()}
                          variant="ghost"
                          onPress={handleNavigateBack}
                        >
                          <ChevronLeft size={20} />
                        </Button>
                        <div className="text-xs text-muted-foreground">
                          {getCurrentPathIndex() + 1} / {session.path.length}
                        </div>
                        <Button
                          isIconOnly
                          className={cn(
                            "text-muted-foreground",
                            "hover:text-foreground",
                            "disabled:opacity-30 disabled:cursor-not-allowed"
                          )}
                          isDisabled={!canGoForward()}
                          variant="ghost"
                          onPress={handleNavigateForward}
                        >
                          <ChevronRight size={20} />
                        </Button>
                      </div>
                    )}

                  <div className="w-full px-4 pb-8 pt-4">
                    <AnimatePresence mode="wait">
                      {centerViewState.kind === "loading_previous_session" && (
                        <DelayedContent key="loading-session" delayMs={400}>
                          <RabbitHoleLoadingState message="Loading session..." variant="sources" />
                        </DelayedContent>
                      )}

                      {centerViewState.kind === "loading_source_analysis" && (
                        <DelayedContent key="analyzing-source" delayMs={400}>
                          <RabbitHoleLoadingState variant="sources" />
                        </DelayedContent>
                      )}

                      {centerViewState.kind === "viewing_source_analysis" && sourceAnalysis && (
                        <RabbitHoleSourceAnalysis
                          key={centerViewState.sourceId}
                          analysis={sourceAnalysis}
                          sourceId={centerViewState.sourceId}
                          onBack={handleBackToArticle}
                        />
                      )}

                      {centerViewState.kind === "generating_new_node" && (
                        <DelayedContent key={`generating-${centerViewState.variant}`} delayMs={400}>
                          <RabbitHoleLoadingState
                            preview={preview}
                            variant={centerViewState.variant}
                          />
                        </DelayedContent>
                      )}

                      {centerViewState.kind === "article_loaded" && activeNode?.articleHtml && (
                        <div key={activeNode.id}>
                          <RabbitHoleArticle
                            sessionId={session?.sessionId}
                            sources={activeNode.sources}
                            activeTakeawayIndex={activeTakeawayIndex}
                            articleHtml={activeNode.articleHtml}
                            nodeId={activeNode.id}
                            takeaways={activeNode.keyTakeaways}
                            title={activeNode.title?.trim() || RABBIT_HOLE_UNTITLED}
                            onActiveSectionChange={setActiveTakeawayIndex}
                            onBranchClick={followBranch}
                          />
                        </div>
                      )}

                      {centerViewState.kind === "article_unavailable" && (
                        <RabbitHoleArticleUnavailable
                          key="article-unavailable"
                          isBusy={isBusy}
                          isRetrying={isRetryingArticle}
                          onRetry={handleRetryArticle}
                        />
                      )}

                      {centerViewState.kind === "empty" && (
                        <RabbitHoleEmptyState
                          onStarterPrompt={(q) => {
                            void desktopChat.sendChatText(q);
                          }}
                        />
                      )}
                    </AnimatePresence>
                  </div>
                </section>

                {/* ── Right column: Sources + Explore Further ── */}
                <AnimatePresence initial={false} mode="popLayout">
                  {!focusMode && (chatOpen || showSourcesColumn) && (
                    <motion.aside
                      key={chatOpen ? "rabbit-hole-assistant" : "rabbit-hole-right-column"}
                      animate={{ opacity: 1, x: 0 }}
                      className={layoutTokens.gridColStart3}
                      exit={{ opacity: 0, x: 32 }}
                      initial={{ opacity: 0, x: 32 }}
                      transition={chromeMotionTransition}
                    >
                      {chatOpen ? (
                        <RabbitHoleAssistantPanel
                          activeNode={activeNode}
                          canGoBack={canGoBack()}
                          isBusy={isBusy}
                          planBudget={desktopChat.planBudget}
                          processingIntensity={desktopChat.processingIntensity}
                          session={session}
                          subagents={desktopChat.subagents}
                          zeroDataRetention={desktopChat.zeroDataRetention}
                          onBranchClick={followBranch}
                          onClose={() => setChatOpen(false)}
                          ensureEmptySession={ensureEmptySessionForChat}
                          onSessionCreated={handleSessionCreated}
                          onNavFromTool={setActiveNode}
                          onNavigateBack={handleNavigateBack}
                          onReset={handleReset}
                          onSourceClick={selectSource}
                        />
                      ) : (
                        <AnimatePresence>
                          {showSourcesColumn && activeNode && (
                            <div key={activeNode.id} className="flex flex-col gap-3">
                              <RabbitHoleSourceList
                                hasBranches={
                                  generatingNodeId !== activeNode.id &&
                                  (activeNode.branchSuggestions ?? []).length > 0
                                }
                                sources={activeNode.sources ?? []}
                                onSourceClick={selectSource}
                              />
                              {generatingNodeId !== activeNode.id && (
                                <RabbitHoleBranchSuggestionsBlock
                                  branches={activeNode.branchSuggestions ?? []}
                                  hasSources={(activeNode.sources ?? []).length > 0}
                                  isLoading={isBusy}
                                  onBranchClick={followBranch}
                                />
                              )}
                            </div>
                          )}
                        </AnimatePresence>
                      )}
                    </motion.aside>
                  )}
                </AnimatePresence>
              </div>
              {/* Keep the dock in the scrollport so the article can pass behind its glass. */}
              <AnimatePresence initial={false}>
                {!focusMode && !chatOpen && (
                  <div
                    key="rabbit-hole-prompt"
                    className={cn(
                      "pointer-events-none sticky bottom-0 z-40 mt-auto shrink-0 pb-4",
                      explorerColumns
                    )}
                  >
                    <div
                      className={cn(
                        "relative w-full min-w-0 px-4",
                        "before:pointer-events-none before:absolute before:inset-x-0 before:-bottom-4 before:h-12 before:mask-x-from-[calc(100%-var(--spacing-inset-lg))] before:mask-t-from-50% before:bg-background/90 before:backdrop-blur-xl",
                        layoutTokens.gridColStart2
                      )}
                    >
                      <motion.div
                        animate={{ opacity: 1, y: 0 }}
                        className="pointer-events-auto"
                        exit={{ opacity: 0, y: 56 }}
                        initial={{ opacity: 0, y: 56 }}
                        transition={chromeMotionTransition}
                      >
                        <RabbitHolePromptBar
                          disabled={desktopChat.bootstrapping}
                          isBusy={isBusy || desktopChat.isStreaming}
                          isLoading={isBusy || desktopChat.isStreaming}
                          sendMessage={desktopChat.sendChatMessage}
                          status={desktopChat.status}
                          stop={desktopChat.stop}
                          onReset={handleReset}
                        />
                      </motion.div>
                    </div>
                  </div>
                )}
              </AnimatePresence>
            </div>
          </main>
        </div>
      </div>
    </Page>
  );
}

const RabbitHoleDebugPanel = ({
  session,
  activeNode,
  centerViewState,
  generatingNodeId,
}: {
  session: RabbitHoleSession | null;
  activeNode: RabbitHoleNode | null;
  centerViewState: CenterViewState;
  generatingNodeId: string | null;
}) => {
  const [debugPanelOpen, setDebugPanelOpen] = useState(false);

  if (process.env.NODE_ENV === "development") {
    const debugSections = [
      { label: "Session", value: session },
      { label: "Active node", value: activeNode },
      { label: "Center view state", value: centerViewState },
      { label: "Generating node ID", value: generatingNodeId },
    ] as const;

    return (
      <div className="fixed right-0 top-1/2 z-50 flex -translate-y-1/2 flex-row items-center justify-end">
        <button
          aria-label={debugPanelOpen ? "Close debug panel" : "Open debug panel"}
          className={cn(
            "flex h-12 w-6 shrink-0 items-center justify-center rounded-l-md border border-r-0 border-border/60 bg-muted/80 text-muted-foreground shadow-sm transition-all duration-200 hover:bg-muted hover:text-foreground hover:w-7",
            debugPanelOpen && "border-r border-border/60 bg-muted"
          )}
          type="button"
          onClick={() => setDebugPanelOpen((o) => !o)}
        >
          {debugPanelOpen ? (
            <PanelRightClose className="size-4" />
          ) : (
            <PanelRightOpen className="size-4" />
          )}
        </button>
        <AnimatePresence>
          {debugPanelOpen && (
            <motion.div
              animate={{ width: 320, height: "55vh", opacity: 1 }}
              className={cn(
                "flex w-80 max-h-[55vh] shrink-0 flex-col overflow-hidden rounded-l-xl border border-r-0 border-border/60 shadow-xl",
                glass()
              )}
              exit={{ width: 0, height: 0, opacity: 0 }}
              initial={{ width: 0, height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
            >
              <div className="flex items-center gap-2 border-b border-border/40 px-4 py-3">
                <Bug aria-hidden className="size-4 text-amber-500/90" />
                <span className="font-commissioner text-sm font-medium tracking-tight text-foreground">
                  Debug
                </span>
                <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-2xs uppercase tracking-wider text-amber-600 dark:text-amber-400/90">
                  dev
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
                {debugSections.map(({ label, value }) => (
                  <Collapsible
                    key={label}
                    defaultOpen
                    className="rounded-lg border border-border/30 bg-muted/20"
                  >
                    <CollapsibleTrigger className="group flex w-full items-center justify-between px-2.5 py-2 text-left transition-colors hover:bg-muted/30 data-[state=open]:rounded-t-lg">
                      <h3 className="font-commissioner text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                        {label}
                      </h3>
                      <ChevronDown
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180"
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <pre className="min-h-8 overflow-x-auto rounded-b-lg rounded-t-none border-t border-border/20 bg-background/60 px-2.5 py-2 font-mono text-2xs leading-relaxed text-foreground/90">
                        {JSON.stringify(value, null, 2)}
                      </pre>
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return null;
};
