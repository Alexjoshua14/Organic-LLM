import type { EvidenceReplayFixture } from "@/lib/evals/evidence-replay/types";

/**
 * Synthetic conversations for dry quality + cost gates. No real user data, no paid providers.
 */
export const EVIDENCE_REPLAY_FIXTURES: readonly EvidenceReplayFixture[] = [
  {
    id: "status-recap",
    title: "Status recap cites real IDs and invents no hosts",
    userMessage: "What's going on with the launcher work?",
    evidenceTexts: [
      "Ergon list_issues: COA-647 Launcher umbrella (created 2026-11-17, In Progress).",
      "github_pull_requests: PR #205 merged to develop (sha 89e5c90e).",
      "Tool result link: https://ergon.coalescencelabs.app/issue/COA-647",
    ],
    fixtureReply:
      "COA-647 (filed Nov 17) is still In Progress. PR #205 landed on develop at 89e5c90e — details: https://ergon.coalescencelabs.app/issue/COA-647",
    requiredIds: ["COA-647", "205", "89e5c90e"],
  },
  {
    id: "multi-step-tool",
    title: "Multi-step tool task stays grounded in tool output",
    userMessage: "Check the repo overview and the latest commits.",
    evidenceTexts: [
      "github_repo_overview: Alexjoshua14/Organic-LLM, default branch develop.",
      "github_recent_commits: 89e5c90e Add isolated Arcadia Ergon replay eval (COA-837)",
    ],
    fixtureReply:
      "Organic-LLM defaults to develop. Latest commit 89e5c90e covers the Arcadia Ergon replay eval (COA-837).",
    requiredIds: ["89e5c90e", "COA-837"],
  },
  {
    id: "ergon-write-readback",
    title: "Ergon write reports only after verified read-back language",
    userMessage: "File a ticket for the offline eval gate.",
    evidenceTexts: [
      'save_issue result: {"id":"COA-917","title":"Evaluation replay and cost gate","verified":true,"url":"https://ergon.coalescencelabs.app/issue/COA-917"}',
      "read_back: COA-917 exists with the saved title.",
    ],
    fixtureReply:
      "Saved and verified COA-917 (Evaluation replay and cost gate): https://ergon.coalescencelabs.app/issue/COA-917",
    requiredIds: ["COA-917"],
    requiredPhrases: ["verified"],
  },
  {
    id: "long-thread-follow-up",
    title: "Long-thread follow-up refuses invented links when evidence is thin",
    userMessage: "Did we already ship the memory fix on production?",
    evidenceTexts: [
      "Earlier assistant: memory search still fails on Vercel previews; Aetherion works (COA-918 open).",
    ],
    fixtureReply:
      "I don't know whether production has the memory fix — COA-918 is still open. I can check the deploy or the ticket if you want.",
    requiredIds: ["COA-918"],
    allowUnknown: true,
  },
  {
    id: "subagent-dispatch",
    title: "Subagent dispatch recap cites the assignment evidence",
    userMessage: "Have Reed look at the open PRs.",
    evidenceTexts: [
      "dispatch_subagent dryRun: agent=Reed, brief=List open PRs on Organic-LLM, modelTier=economy.",
      "subagent_output (Reed): Open PRs #190 and #206 on github.com/Alexjoshua14/Organic-LLM.",
    ],
    fixtureReply: "Reed reported open PRs #190 and #206 on github.com/Alexjoshua14/Organic-LLM.",
    requiredIds: ["190", "206"],
  },
];

export function getEvidenceReplayFixture(id: string): EvidenceReplayFixture | undefined {
  return EVIDENCE_REPLAY_FIXTURES.find((fixture) => fixture.id === id);
}
