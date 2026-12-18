import { SANDBOX_VISIT_VISIBLE_MS } from "./visits";

/** Wait for one uninterrupted foreground view per mounted destination. */
export function observeSandboxView(onVisit: () => void): () => void {
  let recorded = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function checkVisibility() {
    clearTimeout(timer);
    if (recorded || document.visibilityState !== "visible") return;

    timer = setTimeout(() => {
      if (document.visibilityState !== "visible") return;

      recorded = true;
      onVisit();
    }, SANDBOX_VISIT_VISIBLE_MS);
  }

  function onPageShow(event: PageTransitionEvent) {
    if (!event.persisted) return;

    recorded = false;
    checkVisibility();
  }

  document.addEventListener("visibilitychange", checkVisibility);
  window.addEventListener("pageshow", onPageShow);
  checkVisibility();

  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", checkVisibility);
    window.removeEventListener("pageshow", onPageShow);
  };
}
