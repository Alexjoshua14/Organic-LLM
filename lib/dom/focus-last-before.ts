const FOCUSABLE = "a[href], button, input, select, textarea, [contenteditable='true'], [tabindex]";

/**
 * Focuses the last control a person could Tab to before `boundary`, as Shift+Tab would if
 * `boundary` had nothing focusable in it. False when there is none.
 */
export function focusLastBefore(boundary: HTMLElement): boolean {
  const candidates = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];

  for (const candidate of candidates.reverse()) {
    const before =
      boundary.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_PRECEDING &&
      !candidate.contains(boundary);

    if (!before || candidate.tabIndex < 0 || candidate.matches(":disabled")) continue;
    if (candidate.closest("[inert]") || candidate.getClientRects().length === 0) continue;
    candidate.focus();
    if (document.activeElement === candidate) return true;
  }

  return false;
}
