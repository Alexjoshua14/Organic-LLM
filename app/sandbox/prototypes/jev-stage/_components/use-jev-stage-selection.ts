import { useRef, type KeyboardEvent, type PointerEvent } from "react";

import { isEditableEventTarget } from "@/lib/dom/is-editable-event-target";

const CONTENT = ".stage-piece:not([hidden]), .stage-response-copy, [data-stage-approval]";
const AREA = `${CONTENT}, [data-stage-insight]`;

/** Let a click on static text scope Select All without moving focus or interfering with a drag. */
export function useJevStageSelection() {
  const pointedArea = useRef<Element | null>(null);

  function onPointerDownCapture(event: PointerEvent<HTMLElement>) {
    pointedArea.current = event.target instanceof Element ? event.target.closest(AREA) : null;
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const { currentTarget: stage, target } = event;

    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.key.toLowerCase() !== "a" ||
      event.ctrlKey === event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      !(target instanceof Element) ||
      !stage.contains(target) ||
      isEditableEventTarget(target) ||
      target.closest(
        'input, textarea, select, .stage-core-input, dialog, [role="dialog"], [role="alertdialog"]'
      )
    )
      return;

    const selection = window.getSelection();

    if (!selection) return;

    // A click on non-focusable text focuses the lab. Keyboard focus on a child takes priority.
    const area = target === stage ? pointedArea.current : target.closest(AREA);
    const range = document.createRange();

    if (area && stage.contains(area) && !area.closest("[hidden], [inert]")) {
      range.selectNodeContents(area);
    } else {
      // The cards and reply are contiguous in reading order, between the marks and composer.
      const content = stage.querySelectorAll(CONTENT);

      if (!content.length) {
        event.preventDefault();

        return;
      }
      range.setStartBefore(content[0]);
      range.setEndAfter(content[content.length - 1]);
    }

    event.preventDefault();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  return { tabIndex: -1, onPointerDownCapture, onKeyDown };
}
