# Subagent System

Runtime roles and orchestration live under this tree (not docs-only):

| Concern                                                      | Path                                                                                                                             |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Roles `orchestrator` \| `worker`                             | `roles.ts`                                                                                                                       |
| Delegate + 7s return budget                                  | `orchestrator/`                                                                                                                  |
| Multi-thought routing (ZDR, **Jev** `openai/gpt-6-jev`)      | `orchestrator/thought-router.ts`, `dispatch-inbound.ts`, `router-zdr.ts`                                                         |
| Worker progress / milestones / completion                    | `worker/run.ts` + awareness bus                                                                                                  |
| Live worker model runs                                       | `worker/run-with-model.ts` + `orchestrator/execute-assigned-workers.ts`                                                          |
| Orchestrator-authored dispatch + context worktable (COA-258) | `orchestrator/orchestrator-tools.ts`, `worktable/`                                                                               |
| Budget-first worker selection and run limits                 | `orchestrator/cost-policy.ts`, `worker/cost-limits.ts` ([policy](../../../docs/aion/decisions/20261010-subagent-cost-policy.md)) |
| Hard-set subagents, shells, and the Jev help reflex          | `hard-set/` ([README](hard-set/README.md))                                                                                       |
| Lyra research adapters, evidence ledger, and reports         | `research/` ([README](research/README.md))                                                                                       |
| Abstract identity images                                     | `identity/`                                                                                                                      |

Arcadia display roles (`researcher`, `coder`, …) and Speak voice assignment stay in
`lib/arcadia/multitask/`. Condensed cards expose `identityImageUrl`; bind
`ensureSubagentIdentityImage` on create.

See [ADR](../../../docs/aion/decisions/20260925-orchestrator-worker-identity.md).

## Tool activity on the board

Every worker's tool calls are recorded as they start and finish, so the board can show live,
failed and unfinished calls for any agent.

- **Record:** `threads/activity-record.ts` keeps the latest 50 calls of the current assignment and
  saves them one write at a time. It never delays a tool and never fails a run.
- **What may be shown:** `threads/activity-summary.ts` is the only path from a tool call to the
  record. It picks each field by name. Raw input, output and error text never get in, and a tool
  it doesn't know shows only its name. Add a case there to give a new tool a better summary.
- **Storage:** `threads.subagent_activity` on the child thread, as `<goal id>:<ciphertext>`. The
  plain goal id lets the database refuse a write from a run that has been replaced. The column
  comes from `docs/migrations/threads_subagent_activity.sql`; without it, runs record nothing and
  the board still works.
- **Resumed runs:** a resumed assignment keeps its earlier calls, so the trace carries on.
- **Freshness:** the board polls, so a call shorter than one poll appears only once it has ended.
