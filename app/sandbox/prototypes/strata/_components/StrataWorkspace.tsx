"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { PanelRight, X } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { Button } from "@/components/third-party/ui/button";
import { glass } from "@/components/design-system/primitives";
import {
  STRATA_ASSISTANT_SIDE_BY_SIDE_MIN_WIDTH_PX,
  strataWorkspaceChrome,
} from "@/lib/strata/workspace-layout";
import { cn } from "@/lib/utils";

const STRATA_PATH_PREFIX = "/sandbox/prototypes/strata";

type StrataAgentUiContextValue = {
  open: boolean;
  enabled: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
};

const StrataAgentUiContext = createContext<StrataAgentUiContextValue | null>(null);

export function useStrataAgentPanel(): StrataAgentUiContextValue {
  const ctx = useContext(StrataAgentUiContext);

  if (!ctx) {
    throw new Error("useStrataAgentPanel must be used within StrataWorkspace");
  }

  return ctx;
}

export function useOptionalStrataAgentPanel(): StrataAgentUiContextValue | null {
  return useContext(StrataAgentUiContext);
}

/** Opens the Strata assistant panel (only renders under StrataWorkspace). */
export function StrataAssistantOpenHint() {
  const ctx = useOptionalStrataAgentPanel();

  if (!ctx?.enabled) return null;

  return (
    <Button
      className="min-h-11 rounded-full text-xs text-muted-foreground"
      type="button"
      variant="ghost"
      size="sm"
      aria-label="Assistant"
      aria-expanded={ctx.open}
      aria-controls={ctx.open ? "strata-assistant" : undefined}
      aria-keyshortcuts="Meta+Alt+B Control+Alt+B"
      onClick={ctx.toggle}
    >
      <PanelRight aria-hidden />
      Assistant
      <kbd className="hidden font-sans text-xs opacity-80 sm:inline">⌘⌥B</kbd>
    </Button>
  );
}

/**
 * Strata-wide layout: main column + optional right assistant (Cmd+Opt+B / Ctrl+Alt+B).
 * Below `lg` the assistant overlays as a full-viewport sheet so the browser stays
 * full-width; from `lg` up it docks beside the main column.
 * Keyboard listener only applies under `/sandbox/prototypes/strata`.
 */
export function StrataWorkspace({
  children,
  agentPanel,
  agentPanelTitle,
  enabled = true,
}: {
  children: ReactNode;
  agentPanel: ReactNode;
  enabled?: boolean;
  /** Shown top-left when the assistant aside is open (e.g. active persona short label). */
  agentPanelTitle?: string;
}) {
  const pathname = usePathname() ?? "";
  const [requested, setOpen] = useState(false);
  const open = enabled && requested;
  const [docked, setDocked] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const isWide = window.matchMedia(
      `(min-width: ${STRATA_ASSISTANT_SIDE_BY_SIDE_MIN_WIDTH_PX}px)`
    );
    const sync = () => setDocked(isWide.matches);

    sync();
    isWide.addEventListener("change", sync);

    return () => isWide.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    if (!open) return;
    if (docked) close.current?.focus();

    return () => opener.current?.focus();
  }, [open, docked]);
  const toggle = useCallback(() => {
    if (!open && document.activeElement instanceof HTMLElement)
      opener.current = document.activeElement;
    setOpen(!open);
  }, [open]);
  const isStrataRoute = pathname.startsWith(STRATA_PATH_PREFIX);

  useEffect(() => {
    if (!isStrataRoute || !enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (open && docked && e.key === "Escape") {
        e.preventDefault();
        setOpen(false);

        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyB") {
        e.preventDefault();
        toggle();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isStrataRoute, toggle, enabled, open, docked]);

  const value = useMemo(() => ({ open, enabled, setOpen, toggle }), [open, enabled, toggle]);

  if (!isStrataRoute) {
    return <>{children}</>;
  }

  return (
    <StrataAgentUiContext.Provider value={value}>
      <div className={strataWorkspaceChrome.root}>
        <div className={strataWorkspaceChrome.main}>{children}</div>
        {open && docked && (
          <aside
            id="strata-assistant"
            aria-label="Strata assistant"
            className={cn(glass({ opaque: true }), strataWorkspaceChrome.aside)}
          >
            <div className={strataWorkspaceChrome.asideHeader}>
              <span className="truncate text-sm font-medium">{agentPanelTitle ?? "Assistant"}</span>
              <Button
                ref={close}
                variant="ghost"
                aria-label="Close assistant"
                className="size-11 rounded-full"
                onClick={() => setOpen(false)}
              >
                <X aria-hidden />
              </Button>
            </div>
            <div className={strataWorkspaceChrome.asideBody}>{agentPanel}</div>
          </aside>
        )}
        {!docked && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent
              id="strata-assistant"
              className="flex h-dvh max-h-dvh max-w-full flex-col gap-stack-sm border-none p-0 sm:max-w-full sm:rounded-none"
              closeClassName="organic-focus focus:ring-0 focus:ring-offset-0 focus-visible:bg-foreground/10 top-stack-sm right-inset-sm flex size-11 items-center justify-center rounded-full"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                opener.current?.focus();
              }}
            >
              <DialogTitle className="shrink-0 truncate border-b border-border/50 p-inset-lg pr-16 text-base font-medium">
                {agentPanelTitle ?? "Assistant"}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Ask about your Strata pages.
              </DialogDescription>
              <div className={strataWorkspaceChrome.asideBody}>{agentPanel}</div>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </StrataAgentUiContext.Provider>
  );
}
