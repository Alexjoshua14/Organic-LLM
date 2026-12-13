/**
 * Sandbox Experiments registry — single source of truth for `/sandbox/experiments` cards.
 * An experiment is a measured question ("can Jev decide while you type?"), not a UI slice.
 */
export type SandboxExperiment = {
  title: string;
  /** One line: the question the experiment answers. */
  question: string;
  href: string;
};

export const sandboxExperiments: SandboxExperiment[] = [
  {
    title: "Jev × CoreInput",
    question: "Can Jev decide on a draft as fast as you type it, without a dropped frame?",
    href: "/sandbox/experiments/jev-typing",
  },
];
