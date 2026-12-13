"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  createCaptionTipController,
  type CaptionTipController,
  type CaptionTipReason,
  type CaptionTipSnapshot,
} from "./caption-tip-controller";

const CaptionTipContext = createContext<CaptionTipController | null>(null);

export function CaptionTipScope({
  children,
  controller,
}: {
  children: ReactNode;
  /** Optional injected controller for tests. */
  controller?: CaptionTipController;
}) {
  const owned = useRef<CaptionTipController | null>(null);

  if (!controller && owned.current === null) {
    owned.current = createCaptionTipController();
  }

  const value = controller ?? owned.current!;

  useEffect(() => {
    if (controller) return;

    return () => {
      value.dispose();
    };
  }, [controller, value]);

  return <CaptionTipContext.Provider value={value}>{children}</CaptionTipContext.Provider>;
}

function useCaptionTipController(): CaptionTipController {
  const fromContext = useContext(CaptionTipContext);
  const fallback = useRef<CaptionTipController | null>(null);

  if (fromContext) return fromContext;
  if (fallback.current === null) {
    fallback.current = createCaptionTipController();
  }

  return fallback.current;
}

export function useCaptionTip(labelKey?: string) {
  const controller = useCaptionTipController();
  const reactId = useId();
  const id = labelKey ? [labelKey, reactId].join("/") : reactId;

  useEffect(() => () => controller.close(id), [controller, id]);
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getServerSnapshot
  ) as CaptionTipSnapshot;

  const open = snapshot.activeId === id;
  const reason = open ? snapshot.reason : null;

  return useMemo(
    () => ({
      id,
      open,
      reason,
      openNow: (next: CaptionTipReason) => controller.open(id, next),
      close: () => controller.close(id),
      pointerEnter: () => controller.pointerEnter(id),
      pointerLeave: () => controller.pointerLeave(id),
      blur: () => controller.blur(id),
      hold: () => controller.hold(id),
      cancelPending: () => controller.cancelPending(id),
    }),
    [controller, id, open, reason]
  );
}
