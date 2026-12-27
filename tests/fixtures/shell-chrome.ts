/**
 * The shell's fixed sidebar triggers, as `app/session-shell.tsx` places them. That file is a server
 * component (cookies, auth), so a browser fixture can't import it. dissection.spec.ts fails when
 * these stop matching it.
 */
export const PHONE_SIDEBAR_TRIGGER_CLASS =
  "absolute top-[env(safe-area-inset-top,0px)] left-0 z-30 flex h-14 w-20 items-center rounded-br-lg pl-4 md:top-0 md:hidden";
export const DESKTOP_SIDEBAR_TRIGGER_CLASS = "hidden md:flex absolute top-4 left-0 pl-4 z-30";
