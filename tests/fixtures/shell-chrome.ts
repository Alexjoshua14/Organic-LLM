import { workspaceChromeHeight, workspaceChromeTop } from "../../lib/layout/nav-chrome";

/**
 * The shell's fixed sidebar triggers, as `app/session-shell.tsx` places them. That file is a server
 * component (cookies, auth), so a browser fixture can't import it. dissection.spec.ts fails when
 * these stop matching it.
 */
export const PHONE_SIDEBAR_TRIGGER_LAYOUT =
  "absolute left-0 z-30 flex w-20 items-center rounded-br-lg pl-4 md:hidden";
export const PHONE_SIDEBAR_TRIGGER_CLASS = `${workspaceChromeHeight} ${workspaceChromeTop} ${PHONE_SIDEBAR_TRIGGER_LAYOUT}`;
export const DESKTOP_SIDEBAR_TRIGGER_CLASS =
  "desktop-sidebar-trigger absolute top-4 left-0 z-30 hidden items-center pl-4 md:flex";
