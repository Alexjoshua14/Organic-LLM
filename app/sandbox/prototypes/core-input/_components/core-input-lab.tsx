"use client";

import type { LabView } from "../_lib/lab-state";
import type { FocusControlId } from "./focus-stage";

import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useState } from "react";
import { ArrowLeft, SlidersHorizontal, X } from "lucide-react";

import { LAB_COMPOSER_PREF_KEYS, parseProductStory, useCoreInputLabState } from "../_lib/lab-state";
import { useSimulatedChat } from "../_lib/use-simulated-chat";

import { FocusPanel } from "./focus-panel";
import { FOCUS_CONTROLS, FocusStage, parseFocusControl } from "./focus-stage";
import { ProductPanel } from "./product-panel";
import { ProductStage } from "./product-stage";
import { ProductStoryPicker } from "./product-story-picker";

import AdaptiveLiquidChrome from "@/components/background/AdaptiveLiquidChrome";
import Page from "@/components/layout/page";
import { PrototypeAboutPanel } from "@/components/sandbox/PrototypeAboutPanel";
import { SandboxWorkspace } from "@/components/sandbox/SandboxWorkspace";
import { useContextEffortSettings } from "@/hooks/use-context-effort-settings";
import { triggerInsetX, triggerRowAlignY } from "@/lib/layout/nav-chrome";
import { setSettings } from "@/lib/user-settings";
import { cn } from "@/lib/utils";

const EditorStage = dynamic(() => import("./editor-prototype/editor-stage"));

/** One line about each view, beside the view switch where there is room for it. */
const VIEW_COPY: Record<LabView, string> = {
  product: "The shipped composer on a resizable stage. Sends are simulated.",
  focus: "Each footer control on its own. Pinned cells hold a state so you can compare.",
  editor: "Formatted editing, Markdown source and slash commands.",
};

/** The page's side gutters, shared by the header row and the workspace so their edges line up. */
const LAB_GUTTER_CLASS = "mx-auto w-full max-w-8xl px-inset-lg @lg:px-inset-xl @4xl:px-inset-2xl";

export function CoreInputLab() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestedView = searchParams.get("view");
  const view: LabView =
    requestedView === "editor" || requestedView === "focus" ? requestedView : "product";
  const control = parseFocusControl(searchParams.get("control"));
  const story = view === "product" ? parseProductStory(searchParams.get("story")) : null;

  const { state, hydrated, patchProduct, patchFocus, reset } = useCoreInputLabState(story);
  const chat = useSimulatedChat({ outcome: state.product.sendOutcome });
  const contextEffortSettings = useContextEffortSettings();
  const [remountKey, setRemountKey] = useState(0);
  const [noticeSlot, setNoticeSlot] = useState<HTMLElement | null>(null);
  const controlsId = useId();
  const [controlsOpen, setControlsOpen] = useState(false);

  // A pending simulated send or its readout belongs to the previous setup.
  useLayoutEffect(chat.reset, [chat.reset, story]);

  // Escape closes the controls from the button or from inside them, and hands focus back. A menu
  // or the composer that already used the key keeps it.
  useEffect(() => {
    if (!controlsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const toggle = document.querySelector<HTMLElement>(`button[aria-controls="${controlsId}"]`);
      const panel = document.getElementById(controlsId);
      const target = event.target as Node;

      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Hidden where the controls are always shown beside the stage.
      if (!toggle?.offsetParent || !(toggle.contains(target) || panel?.contains(target))) return;
      setControlsOpen(false);
      toggle.focus();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controlsId, controlsOpen]);

  const setParams = useCallback(
    (next: { view?: LabView; control?: FocusControlId | "all"; story?: string }) => {
      const params = new URLSearchParams(searchParams.toString());

      if (next.view !== undefined) {
        if (next.view === "product") params.delete("view");
        else {
          params.set("view", next.view);
          params.delete("story");
        }
      }
      if (next.control !== undefined) {
        if (next.control === "all") params.delete("control");
        else params.set("control", next.control);
      }
      if (next.story !== undefined) {
        if (next.story) params.set("story", next.story);
        else params.delete("story");
      }

      const query = params.toString();

      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const remount = useCallback(() => setRemountKey((key) => key + 1), []);

  const resetComposerPrefs = useCallback(() => {
    for (const key of Object.values(LAB_COMPOSER_PREF_KEYS)) localStorage.removeItem(key);
    remount();
  }, [remount]);

  const resetLab = useCallback(() => {
    reset();
    chat.reset();
    remount();
  }, [chat, remount, reset]);

  const chrome = view === "product" && state.product.backdrop === "chrome";
  const sidebar = { id: controlsId, label: "Lab controls", open: controlsOpen };

  return (
    <Page
      className="items-stretch justify-start overflow-hidden"
      liquidChromeBackground={chrome}
      transparentBackground={chrome}
    >
      {chrome ? <AdaptiveLiquidChrome dimIntensity={0.45} /> : null}

      {/* The stage is sized to the window and scrolls inside. Only a window too short for the
          composer scrolls here. */}
      <div className="@container relative z-10 flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
        <header
          className={cn(
            "mx-auto flex w-full max-w-8xl shrink-0 flex-wrap items-center @lg:gap-inline-lg @lg:pb-stack-md @lg:pt-stack-md",
            triggerRowAlignY
          )}
        >
          <div
            className={cn(
              "flex min-h-14 w-full items-center @lg:min-h-0 @lg:w-auto",
              triggerInsetX
            )}
          >
            <Link
              aria-label="Back to prototypes"
              className="organic-focus organic-lumen-interactive inline-flex min-h-11 min-w-11 items-center justify-center gap-inline-sm rounded-xl px-inset-sm text-sm text-muted-foreground hover:text-foreground"
              href="/sandbox/prototypes"
            >
              <ArrowLeft aria-hidden className="size-4" />
              <span className="hidden @2xl:inline">Prototypes</span>
            </Link>
          </div>
          {/* The right margin clears the fixed control cluster once the title shares its row. */}
          <div className="flex items-center gap-inline-sm px-inset-lg @lg:mr-44 @lg:px-0">
            <h1 className="font-commissioner text-xl font-medium tracking-tight text-foreground @2xl:text-2xl @6xl:text-3xl">
              CoreInput lab
            </h1>
            <PrototypeAboutPanel slug="core-input" />
          </div>
        </header>

        <div
          className={cn(
            LAB_GUTTER_CLASS,
            "flex shrink-0 flex-wrap items-center gap-inline-sm pb-stack-md pt-stack-xs @4xl:gap-6 @6xl:gap-8"
          )}
        >
          <ViewSwitch
            className="flex-1 @4xl:w-60 @4xl:flex-none @6xl:w-72"
            value={view}
            onChange={(next) => setParams({ view: next })}
          />
          <button
            aria-controls={controlsId}
            aria-expanded={controlsOpen}
            aria-label="Lab controls"
            className="organic-focus organic-lumen-interactive inline-flex min-h-11 cursor-pointer items-center gap-inline-sm rounded-xl px-inset-md text-sm font-medium text-foreground @4xl:hidden"
            type="button"
            onClick={() => setControlsOpen((open) => !open)}
          >
            {controlsOpen ? (
              <X aria-hidden className="size-4" />
            ) : (
              <SlidersHorizontal aria-hidden className="size-4" />
            )}
            <span className="hidden @sm:inline">Controls</span>
          </button>
          <p className="hidden min-w-0 flex-1 text-sm text-muted-foreground @4xl:block">
            {VIEW_COPY[view]}
          </p>
          {/* The Next stage says here that it is local, and what its simulation is doing. */}
          {view === "editor" ? (
            <div ref={setNoticeSlot} className="basis-full @4xl:basis-auto" />
          ) : null}
          {view === "product" ? (
            <ProductStoryPicker
              story={story}
              onChange={(id) => setParams({ view: "product", story: id })}
              onReset={resetLab}
            />
          ) : null}
        </div>

        <div
          className={cn(LAB_GUTTER_CLASS, "scroll-area-safe-bottom flex min-h-0 flex-1 flex-col")}
        >
          {view === "editor" ? (
            <EditorStage noticeSlot={noticeSlot} sidebar={sidebar} />
          ) : !hydrated ? null : view === "product" ? (
            <ProductStage
              chat={chat}
              labPreview={Boolean(story)}
              panel={
                <ProductPanel
                  chat={chat}
                  contextEffortBeta={contextEffortSettings.enabled}
                  labPreview={Boolean(story)}
                  patch={patchProduct}
                  state={state.product}
                  onContextEffortBetaChange={(enabled) =>
                    setSettings({ experimentalContextEffort: enabled })
                  }
                  onRemount={remount}
                  onResetComposerPrefs={resetComposerPrefs}
                  onResetLab={resetLab}
                />
              }
              remountKey={remountKey}
              sidebar={sidebar}
              state={state.product}
              onVoiceBarChange={(voiceBar) => patchProduct({ voiceBar })}
            />
          ) : (
            <SandboxWorkspace
              sidebar={
                <div className="space-y-stack-lg">
                  <FocusNav value={control} onChange={(next) => setParams({ control: next })} />
                  <FocusPanel
                    chat={chat}
                    patch={patchFocus}
                    state={state.focus}
                    onResetLab={resetLab}
                  />
                </div>
              }
              stage={{ label: "Focus stage", className: "max-w-none", sidebar }}
            >
              <FocusStage
                chat={chat}
                control={control}
                patch={patchFocus}
                state={state.focus}
                onFocusControl={(next) => setParams({ control: next })}
              />
            </SandboxWorkspace>
          )}
        </div>
      </div>
    </Page>
  );
}

function ViewSwitch({
  value,
  onChange,
  className,
}: {
  value: LabView;
  onChange: (view: LabView) => void;
  className?: string;
}) {
  const views: Array<{ id: LabView; label: string }> = [
    { id: "product", label: "Product" },
    { id: "focus", label: "Focus" },
    { id: "editor", label: "Next" },
  ];

  return (
    <div
      aria-label="Lab view"
      className={cn("flex gap-0.5 rounded-full bg-muted/50 p-0.5", className)}
      role="tablist"
    >
      {views.map((entry) => {
        const active = entry.id === value;

        return (
          <button
            key={entry.id}
            aria-selected={active}
            className={cn(
              "organic-focus organic-lumen-interactive min-h-11 flex-1 cursor-pointer rounded-full px-3 py-1 text-xs font-medium",
              active
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
            role="tab"
            type="button"
            onClick={() => onChange(entry.id)}
          >
            {entry.label}
          </button>
        );
      })}
    </div>
  );
}

function FocusNav({
  value,
  onChange,
}: {
  value: FocusControlId | "all";
  onChange: (control: FocusControlId | "all") => void;
}) {
  const entries: Array<{ id: FocusControlId | "all"; label: string }> = [
    { id: "all", label: "All" },
    ...FOCUS_CONTROLS.map((control) => ({ id: control.id, label: control.title })),
  ];

  return (
    <nav aria-label="Focus a control" className="flex flex-wrap gap-1.5">
      {entries.map((entry) => {
        const active = entry.id === value;

        return (
          <button
            key={entry.id}
            aria-current={active ? "true" : undefined}
            className={cn(
              "rounded-full border px-2.5 py-1 text-2xs transition-colors",
              active
                ? "border-foreground/40 bg-foreground/10 text-foreground"
                : "border-border/60 text-muted-foreground hover:text-foreground"
            )}
            type="button"
            onClick={() => onChange(entry.id)}
          >
            {entry.label}
          </button>
        );
      })}
    </nav>
  );
}
