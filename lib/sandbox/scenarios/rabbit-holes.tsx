"use client";

import type { RabbitHoleTitleRunResult } from "../pipelines/rabbit-holes";
import type { BranchSuggestionRunResult } from "../pipelines/rabbit-holes";
import type { QuestionRefinementRunResult } from "../pipelines/rabbit-holes";
import type { SandboxScenario, SandboxScenarioRecord } from "./registry";
import type { RabbitHoleSessionMetadata } from "@/app/rabbitholes/_lib/sessionStorage";

import React from "react";

import {
  runRabbitHoleTitleScenario,
  runBranchSuggestionScenario,
  runQuestionRefinementScenario,
} from "../pipelines/rabbit-holes";

import {
  TITLE_SCENARIO_SEED_SESSION,
  SAMPLE_ARTICLES,
  REFINEMENT_SCENARIO_SEED,
} from "./fixtures/rabbit-holes";
import { normalizeRabbitHoleTitleScenarioSession } from "./rabbit-hole-title-normalize";

import { SessionCard } from "@/components/rabbit-holes/SessionCard";
import { RabbitHoleBranchSuggestionsBlock } from "@/app/rabbitholes/_components/RabbitHoleBranchSuggestionsBlock";

// --- Title generation scenario ---

type TitleSeed = RabbitHoleSessionMetadata;
type TitleInput = { text: string };
type TitleRunResult = RabbitHoleTitleRunResult;

const titleScenario: SandboxScenario<TitleSeed, TitleInput, TitleRunResult> = {
  id: "rabbit-hole-title",
  namespace: "rabbit-holes",
  label: "Title generation",
  description: "Send text or HTML to generate a session title.",
  inputMode: "chat",
  environmentRequirements: ["fixture"],
  getSeedData: (environment) => ({
    ...TITLE_SCENARIO_SEED_SESSION,
    rootTitle: environment.type === "ephemeral" ? "" : TITLE_SCENARIO_SEED_SESSION.rootTitle,
  }),
  run: async (input) => {
    const text = (input as TitleInput).text ?? "";

    return runRabbitHoleTitleScenario(text);
  },
  normalize: (raw) => ({
    session: normalizeRabbitHoleTitleScenarioSession(raw, TITLE_SCENARIO_SEED_SESSION),
  }),
  render: ({ seedData, normalizedResult, runState }) => {
    if (!seedData.rootTitle && !runState?.title) return null;
    const session: RabbitHoleSessionMetadata =
      (normalizedResult as { session: RabbitHoleSessionMetadata } | null)?.session ??
      (runState?.title != null ? { ...seedData, rootTitle: runState.title } : seedData);

    return (
      <div className="w-full">
        <SessionCard session={session} showDelete={false} />
      </div>
    );
  },
  getDebugData: (_input, rawRunResult) => ({
    trace: rawRunResult.trace,
    title: rawRunResult.title,
  }),
};

// --- Branch suggestions scenario ---

type BranchSeed = { articles: typeof SAMPLE_ARTICLES; selectedIndex: number };
type BranchInput = {
  context: string;
  rootQuestion?: string;
  pathHistory?: string;
};
type BranchRunResult = BranchSuggestionRunResult;

const branchScenario: SandboxScenario<BranchSeed, BranchInput, BranchRunResult> = {
  id: "rabbit-hole-branches",
  namespace: "rabbit-holes",
  label: "Branch suggestions",
  description: "Load an article or write your own context to suggest paths to explore.",
  inputMode: "hybrid",
  environmentRequirements: ["fixture"],
  getSeedData: () => ({
    articles: SAMPLE_ARTICLES,
    selectedIndex: 0,
  }),
  run: async (input) => {
    const i = input as BranchInput;

    return runBranchSuggestionScenario({
      context: i.context,
      rootQuestion: i.rootQuestion,
      pathHistory: i.pathHistory,
    });
  },
  normalize: (raw) => ({ branches: raw.branches }),
  render: ({ runState }) => {
    const branches = runState?.branches ?? [];

    if (!runState || runState.trace.error) return null;
    if (!branches.length) return <p role="status">No suggestions returned.</p>;

    return (
      <div className="organic-focus-scope w-full min-w-0">
        <RabbitHoleBranchSuggestionsBlock
          branches={branches}
          hasSources={false}
          isLoading={false}
        />
      </div>
    );
  },
  getDebugData: (_input, rawRunResult) => ({
    trace: rawRunResult.trace,
    branchesCount: rawRunResult.branches.length,
  }),
};

// --- Question refinement scenario ---

type RefineSeed = { pathHistory: string };
type RefineInput = { question: string; pathHistory?: string };
type RefineRunResult = QuestionRefinementRunResult;

const refinementScenario: SandboxScenario<RefineSeed, RefineInput, RefineRunResult> = {
  id: "rabbit-hole-refine",
  namespace: "rabbit-holes",
  label: "Question refinement",
  description: "Send a question to make it clearer and more specific.",
  inputMode: "chat",
  environmentRequirements: ["fixture"],
  getSeedData: (environment) => ({
    pathHistory: environment.type === "ephemeral" ? "" : REFINEMENT_SCENARIO_SEED.pathHistory,
  }),
  run: async (input, seedData) => {
    const i = input as RefineInput & { text?: string };
    const question = typeof i.text === "string" ? i.text : i.question;

    return runQuestionRefinementScenario({
      question,
      pathHistory: i.pathHistory ?? seedData.pathHistory,
    });
  },
  normalize: (raw) => ({
    refinedQuestion: raw.refinedQuestion,
    originalQuestion: null as string | null,
  }),
  render: ({ seedData, runState, lastInput }) => {
    const refined = runState?.refinedQuestion ?? null;
    const originalQuestion =
      lastInput &&
      ("question" in lastInput
        ? (lastInput as RefineInput).question
        : "text" in lastInput
          ? (lastInput as { text: string }).text
          : null);

    return (
      <div className="space-y-stack-md">
        {seedData.pathHistory && (
          <div className="rounded-2xl bg-muted/50 p-inset-lg">
            <h3 className="font-commissioner text-xs uppercase tracking-wider text-muted-foreground mb-2">
              Path history (seed)
            </h3>
            <p className="text-sm text-foreground">{seedData.pathHistory}</p>
          </div>
        )}
        {(originalQuestion != null || refined != null) && (
          <>
            {originalQuestion != null && (
              <div className="rounded-lg border border-border bg-card/80 p-4">
                <h3 className="font-commissioner text-xs uppercase tracking-wider text-muted-foreground mb-2">
                  Original question
                </h3>
                <p className="text-sm text-foreground">{originalQuestion}</p>
              </div>
            )}
            <div className="rounded-lg border border-border bg-card/80 p-4">
              <h3 className="font-commissioner text-xs uppercase tracking-wider text-muted-foreground mb-2">
                Refined question
              </h3>
              <p className="text-sm font-medium text-foreground">{refined ?? "—"}</p>
            </div>
          </>
        )}
      </div>
    );
  },
  getDebugData: (input, rawRunResult) => ({
    trace: rawRunResult.trace,
    originalQuestion: input.question ?? (input as { text?: string }).text,
    refinedQuestion: rawRunResult.refinedQuestion,
  }),
};

export const rabbitHolesScenarios: SandboxScenarioRecord[] = [
  titleScenario as SandboxScenarioRecord,
  branchScenario as SandboxScenarioRecord,
  refinementScenario as SandboxScenarioRecord,
];

export { titleScenario, branchScenario, refinementScenario };
export type { BranchSeed };
