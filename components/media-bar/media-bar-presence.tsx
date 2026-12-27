"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";

import { MEDIA_BAR_EASE, MEDIA_BAR_ENTER_MS, MEDIA_BAR_EXIT_MS } from "./media-bar-timing";

/** Focusing a text field on a touch screen opens the keyboard, which nobody asked for here. */
function opensTouchKeyboard(el: HTMLElement): boolean {
  return (
    el.matches("input, textarea, [contenteditable='true']") &&
    Boolean(window.matchMedia?.("(pointer: coarse)").matches)
  );
}

/**
 * Raises and lowers a media bar, and keeps keyboard focus from falling off the page with it.
 *
 * A leaving bar is inert: its audio or call has already ended, so nothing in it may be pressed
 * again while it slides away. To take a bar down at once (live voice replacing read-aloud),
 * unmount this instead of clearing `show`.
 */
export function MediaBarPresence({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <AnimatePresence>{show ? <MediaBarMotion>{children}</MediaBarMotion> : null}</AnimatePresence>
  );
}

function MediaBarMotion({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  const present = useIsPresent();
  const reduceMotion = useReducedMotion();
  const hidden = { y: reduceMotion ? 0 : "100%", opacity: 0 };

  useLayoutEffect(() => {
    const el = ref.current;

    openerRef.current = document.activeElement;

    // Taken down without an exit, with focus inside: hold it in the drawer the next bar uses.
    // An exit has already moved focus out by this point.
    return () => {
      if (!el?.contains(document.activeElement)) return;
      el.closest<HTMLElement>("[data-core-input-media-drawer]")?.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;

    if (!el) return;
    if (!present && el.contains(document.activeElement)) {
      const opener = openerRef.current;

      if (opener instanceof HTMLElement && opener.isConnected && !opensTouchKeyboard(opener)) {
        opener.focus({ preventScroll: true });
      }
    }
    // After focus has moved: making a focused control inert would drop focus on the page body.
    el.inert = !present;
  }, [present]);

  return (
    <motion.div
      ref={ref}
      animate={{ y: 0, opacity: 1 }}
      // One grid cell for every bar, so a bar entering while another leaves never sits beside it.
      className="col-start-1 row-start-1 w-full min-w-0"
      exit={{ ...hidden, transition: { duration: MEDIA_BAR_EXIT_MS / 1000, ease: MEDIA_BAR_EASE } }}
      initial={hidden}
      transition={{ duration: MEDIA_BAR_ENTER_MS / 1000, ease: MEDIA_BAR_EASE }}
    >
      {children}
    </motion.div>
  );
}
