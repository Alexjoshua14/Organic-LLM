"use client";

import type { UIMessage } from "ai";

import dynamic from "next/dynamic";
import { Check, CheckIcon, Copy, Layers, Microscope, Pin, Volume2 } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Loader } from "@/components/third-party/ai-elements/loader";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/third-party/ui/tooltip";
import { glass } from "@/components/design-system/primitives";
import { useAssistantTtsAction } from "@/hooks/use-assistant-tts-action";
import { copyTextToClipboard } from "@/lib/clipboard/copy";
import { addPinnedFromChat } from "@/lib/tts/pinned-to-speak";
import { cn } from "@/lib/utils";

const CaptureDialog = dynamic(() =>
  import("@/components/strata/work/CaptureDialog").then((m) => m.CaptureDialog)
);

/**
 * Tier map (COA-907):
 * - Tier 1 (always visible): Read aloud
 * - Tier 2 (quiet until hover / focus-within / coarse pointer): Pin, Copy, Strata, Dissect
 *
 * Height stays `h-8` whether tier-2 is quiet or revealed — opacity only, no layout shift.
 */

/** Matches `glass({ opaque: true })` affordance for hover / focus-visible on icon triggers. */
const messageActionGlassHover =
  "hover:bg-background-tertiary/75 dark:hover:bg-background-tertiary/75 hover:backdrop-blur-2xl hover:backdrop-brightness-110 dark:hover:backdrop-brightness-200 hover:border-foreground/10";

const messageActionButtonClass = cn(
  "relative z-0 inline-flex h-8 w-8 min-w-8 shrink-0 transform-gpu cursor-pointer touch-manipulation select-none appearance-none items-center justify-center overflow-hidden rounded-md border border-border/30 bg-transparent text-xs text-foreground disabled:pointer-events-none disabled:opacity-50",
  "transition-colors duration-200 motion-reduce:transition-none",
  messageActionGlassHover,
  "organic-focus",
  "active:scale-95 motion-reduce:active:scale-100"
);

const tooltipGlassClass = cn(
  glass({ opaque: true }),
  "border border-border/50 text-foreground shadow-md",
  "[&>svg:last-of-type]:hidden"
);

/**
 * Fine-pointer hover devices: tier-2 stays quiet until the message group is hovered or
 * anything in the actions row takes focus. Coarse / no-hover (touch): always revealed.
 */
const tier2RevealClass = cn(
  "transition-opacity duration-200 motion-reduce:transition-none",
  "opacity-100",
  "[@media(hover:hover)_and_(pointer:fine)]:opacity-0",
  "[@media(hover:hover)_and_(pointer:fine)]:pointer-events-none",
  "[@media(hover:hover)_and_(pointer:fine)]:group-hover/ai-message:opacity-100",
  "[@media(hover:hover)_and_(pointer:fine)]:group-hover/ai-message:pointer-events-auto",
  "[@media(hover:hover)_and_(pointer:fine)]:group-focus-within/ai-message:opacity-100",
  "[@media(hover:hover)_and_(pointer:fine)]:group-focus-within/ai-message:pointer-events-auto",
  "[@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100",
  "[@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto"
);

function MessageActionIconButton({
  ariaLabel,
  tooltip,
  onPress,
  disabled,
  ariaBusy,
  children,
}: {
  ariaLabel: string;
  tooltip: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  ariaBusy?: boolean;
  children: ReactNode;
}) {
  // Mount the portal on first hover or focus. An activated action can open another
  // surface immediately. Its Escape must not go to a tooltip still fading out.
  const [used, setUsed] = useState(false);

  return (
    <Tooltip
      withinProvider
      onOpenChange={(open) => {
        if (open) setUsed(true);
      }}
    >
      <TooltipTrigger
        aria-busy={ariaBusy}
        aria-label={ariaLabel}
        className={messageActionButtonClass}
        disabled={disabled}
        type="button"
        onClick={() => {
          setUsed(false);
          onPress();
        }}
      >
        {children}
      </TooltipTrigger>
      {used && (
        <TooltipContent className={tooltipGlassClass} side="top" sideOffset={6}>
          {tooltip}
        </TooltipContent>
      )}
    </Tooltip>
  );
}

const TTS_ARIA = "Read aloud";
const PIN_ARIA = "Pin to Speak — save on the Speak page to generate or download audio.";
const COPY_ARIA = "Copy this message.";
const DISSECT_ARIA = "Dissect: see what went into this reply";

// Only the playback button needs to update when the audio dock or playing clip changes.
function ReadAloudAction({ text }: { text: string }) {
  const { handleSpeak, isProcessingThisClip, showOverlay } = useAssistantTtsAction(text);

  return (
    <div className="relative inline-flex" data-message-action-tier="1">
      <MessageActionIconButton
        ariaBusy={isProcessingThisClip}
        ariaLabel={TTS_ARIA}
        disabled={isProcessingThisClip}
        tooltip={
          <span className="text-xs text-balance">
            <span className="font-medium text-foreground">{TTS_ARIA}</span>
            <span className="mt-1 block text-muted-foreground font-normal leading-snug">
              Uses your TTS settings (whole message or first section).
            </span>
          </span>
        }
        onPress={handleSpeak}
      >
        {isProcessingThisClip ? (
          <Loader className="size-4 shrink-0" />
        ) : (
          <Volume2 className="size-4" />
        )}
      </MessageActionIconButton>

      <div
        className={cn(
          glass(),
          "absolute top-10 md:top-4 left-1/2 z-10 -translate-x-1/2 flex items-center gap-2 px-6 py-2 rounded-xl transition-opacity pointer-events-none",
          showOverlay ? "visible opacity-100" : "invisible opacity-0"
        )}
      >
        {showOverlay && (
          <div className="flex items-center gap-2 shrink-0">
            <Loader className="w-5 h-5 shrink-0" />
            <span className="text-sm text-foreground">Loading audio…</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function AssistantMessageActions({
  text,
  capture,
  showPinAndCopy,
  onDissect,
  onDissectIntent,
}: {
  text: string;
  capture?: { threadId: string; message: UIMessage };
  showPinAndCopy: boolean;
  /** Opens this reply's dissection. Omitted where the surface doesn't offer it. */
  onDissect?: () => void;
  /** Hover / focus on the action: warm the dissection title. */
  onDissectIntent?: () => void;
}) {
  const [capturing, setCapturing] = useState(false);
  const [pinAck, setPinAck] = useState(false);
  const [copied, setCopied] = useState(false);

  const handlePin = useCallback(async () => {
    if (!text.trim()) return;
    try {
      await addPinnedFromChat(text);
      setPinAck(true);
      toast.success("Pinned to Speak", {
        description: "Open the Speak page to generate audio or download.",
        action: {
          label: "Open Speak",
          onClick: () => window.open("/speak", "_self"),
        },
      });
      setTimeout(() => setPinAck(false), 2000);
    } catch (err) {
      // eslint-disable-next-line no-console -- surfaced via toast; log aids debugging
      console.warn("Pin to Speak failed:", err);
      toast.error("Failed to pin to Speak");
    }
  }, [text]);

  const handleCopy = useCallback(async () => {
    try {
      const ok = await copyTextToClipboard(text);

      if (!ok) throw new Error("copy failed");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Copied to clipboard");
    } catch (err) {
      // eslint-disable-next-line no-console -- surfaced via toast; log aids debugging
      console.warn("Clipboard write failed:", err);
      toast.error("Failed to copy to clipboard");
    }
  }, [text]);

  const hasTier2 = showPinAndCopy || Boolean(onDissect);

  return (
    <TooltipProvider>
      <div
        className="organic-focus-scope flex h-8 w-full gap-2"
        data-message-actions=""
        data-message-actions-tier1="read-aloud"
        data-message-actions-tier2={
          hasTier2 ? (capture ? "pin,copy,strata,dissect" : "pin,copy,dissect") : undefined
        }
      >
        <ReadAloudAction text={text} />

        {showPinAndCopy ? (
          <div className={cn("inline-flex gap-2", tier2RevealClass)} data-message-action-tier="2">
            <MessageActionIconButton ariaLabel={PIN_ARIA} tooltip={PIN_ARIA} onPress={handlePin}>
              {pinAck ? <Check className="size-4" /> : <Pin className="size-4" />}
            </MessageActionIconButton>
            <MessageActionIconButton ariaLabel={COPY_ARIA} tooltip={COPY_ARIA} onPress={handleCopy}>
              {copied ? <CheckIcon className="size-4" /> : <Copy className="size-4" />}
            </MessageActionIconButton>
            {capture && (
              <MessageActionIconButton
                ariaLabel="Bring to Strata"
                tooltip="Bring to Strata"
                onPress={() => setCapturing(true)}
              >
                <Layers className="size-4" />
              </MessageActionIconButton>
            )}
          </div>
        ) : null}

        {capture && capturing && (
          <CaptureDialog input={{ ...capture, text }} onClose={() => setCapturing(false)} />
        )}
        {onDissect ? (
          <span
            className={cn("inline-flex", tier2RevealClass)}
            data-dissect-action
            data-message-action-tier="2"
            onFocusCapture={onDissectIntent}
            onPointerEnter={onDissectIntent}
          >
            <MessageActionIconButton
              ariaLabel={DISSECT_ARIA}
              tooltip={
                <span className="text-xs text-balance">
                  <span className="font-medium text-foreground">Dissect</span>
                  <span className="mt-1 block font-normal leading-snug text-muted-foreground">
                    The context, model, tokens and cost behind this reply.
                  </span>
                </span>
              }
              onPress={onDissect}
            >
              <Microscope className="size-4" />
            </MessageActionIconButton>
          </span>
        ) : null}
      </div>
    </TooltipProvider>
  );
}
