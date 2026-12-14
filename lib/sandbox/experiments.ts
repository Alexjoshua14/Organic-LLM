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
  {
    title: "Send readiness",
    question: "Can the model, its cache cost and a compaction call be ready before you hit send?",
    href: "/sandbox/experiments/send-readiness",
  },
  {
    title: "Steer or queue",
    question: "While a reply streams, can Jev tell a correction from a follow-up before you act?",
    href: "/sandbox/experiments/steer-or-queue",
  },
  {
    title: "Turn end",
    question: "Can Jev tell a finished spoken turn from a pause sooner than a silence timer?",
    href: "/sandbox/experiments/turn-end",
  },
];
