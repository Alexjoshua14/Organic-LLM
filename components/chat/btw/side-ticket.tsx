"use client";

import type { SideTicket as SideTicketData } from "@/lib/chat/btw-tickets";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { XIcon } from "lucide-react";
import { useRef, type ComponentProps, type PointerEvent } from "react";

import {
  ERGON_TICKET_DETAIL,
  ERGON_TICKET_TITLE,
  ErgonTicketBody,
  ErgonTicketHeading,
  ticketDetail,
} from "@/components/chat/ergon-ticket-details";
import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/third-party/ui/sheet";
import { cn } from "@/lib/utils";

/** Matches the /btw panel it opens from. */
const SIDE_TICKET_ENTER_S = 0.2;
const SIDE_TICKET_EXIT_S = 0.14;

type SideTicketProps = {
  ticket: SideTicketData;
  open: boolean;
  /** Beside the conversation where the chat is wide enough; otherwise a drawer over it. */
  beside: boolean;
  onClose: () => void;
};

/** An Ergon ticket opened from a `/btw` side question. */
export function SideTicket({ ticket, open, beside, onClose }: SideTicketProps) {
  return beside ? (
    <AnimatePresence>
      {open ? <TicketPanel key="ticket" ticket={ticket} onClose={onClose} /> : null}
    </AnimatePresence>
  ) : (
    <TicketDrawer open={open} ticket={ticket} onClose={onClose} />
  );
}

/** Focus goes back to the side thread's row for this ticket, when the row is still there. */
function focusTicketRow(id: string): boolean {
  const row = document.querySelector<HTMLElement>(`[data-side-ticket-row="${id}"]`);

  row?.focus({ preventScroll: true });

  return row !== null;
}

function CloseButton(props: ComponentProps<typeof Button>) {
  return (
    <Button
      aria-label="Close ticket"
      className="size-11 shrink-0 text-muted-foreground"
      size="icon"
      type="button"
      variant="ghost"
      {...props}
    >
      <XIcon aria-hidden="true" className="size-4" />
    </Button>
  );
}

/** The heading and ✕ stay put; only the ticket's contents scroll. */
function TicketScroll({ issue, pullRequests }: Pick<SideTicketData, "issue" | "pullRequests">) {
  return (
    <div className="mobile-safe-bottom min-h-0 overflow-y-auto overscroll-contain">
      <div className="px-inset-md pb-inset-md">
        <ErgonTicketBody issue={issue} pullRequests={pullRequests} />
      </div>
    </div>
  );
}

type TicketViewProps = Pick<SideTicketProps, "ticket" | "onClose">;

/** Not a dialog: it takes no focus, so the person can keep typing while it is open. */
function TicketPanel({ ticket: { issue, pullRequests }, onClose }: TicketViewProps) {
  const reduceMotion = useReducedMotion();
  const panelRef = useRef<HTMLElement | null>(null);
  const close = () => {
    if (panelRef.current?.contains(document.activeElement)) focusTicketRow(issue.id);
    onClose();
  };

  return (
    <motion.aside
      ref={panelRef}
      animate={{ opacity: 1, x: 0, transition: { duration: SIDE_TICKET_ENTER_S, ease: "easeOut" } }}
      aria-label={`Ergon ticket ${issue.id}`}
      className="absolute bottom-0 right-0 top-(--workspace-chrome-clearance) z-20 w-96 pb-4 pe-inset-md"
      exit={{
        opacity: 0,
        x: reduceMotion ? 0 : 4,
        transition: { duration: SIDE_TICKET_EXIT_S, ease: "easeIn" },
      }}
      initial={{ opacity: 0, x: reduceMotion ? 0 : 8 }}
      onKeyDown={(event) => {
        // A dialog opened from a ticket pill inside has already used this Escape.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        close();
      }}
    >
      <div
        className={cn(
          glass({ opaque: true }),
          "flex h-full flex-col gap-stack-md overflow-hidden rounded-xl pt-inset-md"
        )}
      >
        <div className="flex shrink-0 items-start gap-inline-sm pe-inset-sm ps-inset-md">
          <div className="min-w-0 flex-1">
            <ErgonTicketHeading
              detail={<p className={ERGON_TICKET_DETAIL}>{ticketDetail(issue)}</p>}
              title={<h2 className={cn(ERGON_TICKET_TITLE, "font-semibold")}>{issue.title}</h2>}
            />
          </div>
          <CloseButton onClick={close} />
        </div>
        <TicketScroll issue={issue} pullRequests={pullRequests} />
      </div>
    </motion.aside>
  );
}

/** Dragging the drawer's top down past this share of its height closes it. */
const DRAG_CLOSE_SHARE = 0.25;

const DRAG_ZONE = "shrink-0 cursor-grab touch-none select-none active:cursor-grabbing";

function useDragToClose(onClose: () => void) {
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const startY = useRef<number | null>(null);

  const drag = (event: PointerEvent) =>
    startY.current === null ? 0 : Math.max(0, event.clientY - startY.current);

  const settle = () => {
    startY.current = null;
    drawerRef.current?.style.removeProperty("transition");
    drawerRef.current?.style.removeProperty("translate");
  };

  return {
    drawerRef,
    dragProps: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        startY.current = event.clientY;
        event.currentTarget.setPointerCapture(event.pointerId);
        drawerRef.current?.style.setProperty("transition", "none");
      },
      onPointerMove: (event: PointerEvent) => {
        if (startY.current === null) return;
        drawerRef.current?.style.setProperty("translate", `0 ${drag(event)}px`);
      },
      onPointerUp: (event: PointerEvent) => {
        const drawer = drawerRef.current;

        // Leave the drawer where the finger let go: its exit animation carries on from there.
        if (drawer && drag(event) > drawer.offsetHeight * DRAG_CLOSE_SHARE) {
          startY.current = null;
          onClose();

          return;
        }
        settle();
      },
      onPointerCancel: settle,
    },
  };
}

function TicketDrawer({
  ticket: { issue, pullRequests },
  open,
  onClose,
}: TicketViewProps & { open: boolean }) {
  const { drawerRef, dragProps } = useDragToClose(onClose);

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        ref={drawerRef}
        className={cn(
          "mx-auto max-h-5/6 w-full max-w-2xl gap-stack-md rounded-t-xl border-b-0",
          "data-[state=closed]:duration-200 data-[state=open]:duration-300",
          // The sheet's own small ✕; the header has a full-size one.
          "[&>button]:hidden"
        )}
        overlayPriority="chrome"
        side="bottom"
        onCloseAutoFocus={(event) => {
          if (focusTicketRow(issue.id)) event.preventDefault();
        }}
      >
        <div className={cn(DRAG_ZONE, "flex justify-center pt-stack-sm")} {...dragProps}>
          <span aria-hidden className="h-1 w-9 rounded-full bg-muted-foreground/35" />
        </div>
        <div className="flex shrink-0 items-start gap-inline-sm pe-inset-sm">
          <div className={cn(DRAG_ZONE, "min-w-0 flex-1 ps-inset-md")} {...dragProps}>
            <ErgonTicketHeading
              detail={
                <SheetDescription className={ERGON_TICKET_DETAIL}>
                  {ticketDetail(issue)}
                </SheetDescription>
              }
              title={<SheetTitle className={ERGON_TICKET_TITLE}>{issue.title}</SheetTitle>}
            />
          </div>
          <SheetClose asChild>
            <CloseButton />
          </SheetClose>
        </div>
        <TicketScroll issue={issue} pullRequests={pullRequests} />
      </SheetContent>
    </Sheet>
  );
}
