export { assembleEvidenceReplayPrompt, surfaceForCase } from "@/lib/evals/evidence-replay/assemble";
export {
  EVIDENCE_REPLAY_FIXTURES,
  getEvidenceReplayFixture,
} from "@/lib/evals/evidence-replay/fixtures";
export {
  DEFAULT_EVIDENCE_REPLAY_BASELINE,
  buildEvidenceReplayBaselineFromFixtures,
  inventedHostShouldFail,
  runEvidenceReplayDrySuite,
  scoreEvidenceReplayCase,
} from "@/lib/evals/evidence-replay/gates";
export type {
  EvidenceReplayAssembly,
  EvidenceReplayBaseline,
  EvidenceReplayCaseId,
  EvidenceReplayCaseReport,
  EvidenceReplayFixture,
  EvidenceReplaySuiteReport,
} from "@/lib/evals/evidence-replay/types";
