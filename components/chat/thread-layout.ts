/** The route fallback and the live thread occupy the same box inside Page. */
export const threadLayout = {
  frame: "flex w-full min-w-0 flex-col overflow-x-hidden",
  viewport: "sm:max-h-[calc(100dvh-var(--spacing)*8)]",
  column: "mx-auto flex w-full max-w-232 flex-col",
  dock: "flex w-full shrink-0 flex-col gap-2 px-4 pb-1 sm:px-7 md:pb-4",
  composer: "relative mx-auto flex w-full max-w-4xl flex-col gap-2",
} as const;
