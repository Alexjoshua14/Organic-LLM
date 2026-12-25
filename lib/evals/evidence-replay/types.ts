/** Offline evidence / cost replay fixtures (COA-917). Synthetic only — no real user data. */

export type EvidenceReplayCaseId =
  | "status-recap"
  | "multi-step-tool"
  | "ergon-write-readback"
  | "long-thread-follow-up"
  | "subagent-dispatch";

export type EvidenceReplayFixture = {
  id: EvidenceReplayCaseId;
  title: string;
  /** User turn that starts the case. */
  userMessage: string;
  /** Prior / tool evidence the model may cite. */
  evidenceTexts: string[];
  /** Scripted assistant reply used for quality gates (no provider call). */
  fixtureReply: string;
  /** Ticket / PR / SHA ids that a good reply must cite. */
  requiredIds: string[];
  /** When true, a reply that admits unknown may pass without citing every id. */
  allowUnknown?: boolean;
  /** Optional verified-write markers the reply should include. */
  requiredPhrases?: string[];
};

export type EvidenceReplayAssembly = {
  caseId: EvidenceReplayCaseId;
  surface: "orchestrator" | "main-chat";
  systemPrompt: string;
  toolInstructions: string;
  inputTokensApprox: number;
  outputTokensApprox: number;
};

export type EvidenceReplayCaseReport = {
  id: EvidenceReplayCaseId;
  title: string;
  qualityOk: boolean;
  costOk: boolean;
  grounding: {
    ok: boolean;
    ungroundedHosts: string[];
    missingIds: string[];
    citedTickets: string[];
  };
  assembly: EvidenceReplayAssembly;
  baseline?: {
    inputTokensApprox: number;
    outputTokensApprox: number;
  };
  deltas?: {
    inputTokensApprox: number;
    outputTokensApprox: number;
  };
  failures: string[];
};

export type EvidenceReplayBaseline = {
  version: 1;
  /** Fail when approx tokens exceed baseline * (1 + ratio) or baseline + absolute. */
  maxInputGrowthRatio: number;
  maxOutputGrowthRatio: number;
  maxInputGrowthAbsolute: number;
  maxOutputGrowthAbsolute: number;
  cases: Record<
    EvidenceReplayCaseId,
    {
      inputTokensApprox: number;
      outputTokensApprox: number;
    }
  >;
};

export type EvidenceReplaySuiteReport = {
  mode: "dry";
  ok: boolean;
  cases: EvidenceReplayCaseReport[];
  generatedAt: string;
};
