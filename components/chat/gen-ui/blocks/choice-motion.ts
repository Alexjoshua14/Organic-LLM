/** Tailwind duration-150 / duration-200 in seconds for Motion. See docs/design/gen-ui-choice.md. */
export const choiceMotion = {
  collapse: { duration: 0.15, ease: "easeOut" },
  reveal: { duration: 0.2, ease: "easeOut" },
  instant: { duration: 0 },
} as const;
