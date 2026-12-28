# AGENTS.md

Organic LLM — a full-stack Next.js AI app and design lab: chat, persistent memory,
rabbit-hole research, generative UI, a Speak voice agent, and shippable packages under `llm/`.

Runtime: Node ≥ 20.19 (22.x in production), **Bun** as package manager and test runner (`bun.lock`).

## Read before you work

Route to the doc that owns the topic. Do not re-derive what is already written down.

| Working on | Read first |
|------------|------------|
| Product or feature specs, decisions, roadmap | [`docs/hub/README.md`](docs/hub/README.md) |
| Speak / voice | [`docs/speak/README.md`](docs/speak/README.md) |
| Remy / meal prep | [`docs/remy/README.md`](docs/remy/README.md) |
| UI, motion, spacing, loading states | [`docs/design/README.md`](docs/design/README.md) |
| Architecture orientation | [`docs/INDEX.md`](docs/INDEX.md) |
| Chat tools and the assistant toolbelt | [`docs/chat-tools.md`](docs/chat-tools.md) |
| A new hard-set subagent (Subagent lab) | [`lib/llm/subagents/hard-set/README.md`](lib/llm/subagents/hard-set/README.md) |
| Threads, persistence, encryption | [`docs/thread-session-architecture.md`](docs/thread-session-architecture.md) |
| Signing in to check your work (agent test account) | [`docs/agent-test-account.md`](docs/agent-test-account.md) |
| Setup, env vars, PRs | [`CONTRIBUTING.md`](CONTRIBUTING.md) |

## Shared agent instructions

Shared skills and rules live in `.agents/`; keep tool-specific directories as adapters, not
separate copies. Claude loads this file through `CLAUDE.md`; Codex and Cursor use `AGENTS.md`.
When a task matches a skill below, read its `SKILL.md` before working:

- New hard-set subagents: [new-subagent](.agents/skills/new-subagent/SKILL.md).
- Product hub maintenance: [organic-llm-hub](.agents/skills/organic-llm-hub/SKILL.md).
- Subagent card or card lab changes: [subagent-card-lab](.agents/skills/subagent-card-lab/SKILL.md).
- App versioning: [app-semver](.agents/skills/app-semver/SKILL.md).
- Release note for every shipped change: [release-notes](.agents/skills/release-notes/SKILL.md).
- Code walkthrough domain maps: [code-walkthrough-domains](.agents/skills/code-walkthrough-domains/SKILL.md).
- Spring-driven layout morphs: [nebulae-morph-physics](.agents/skills/nebulae-morph-physics/SKILL.md).
- Preview branch integration: [preview-branch](.agents/skills/preview-branch/SKILL.md).
- Dependent PR chains: [stacked-pull-requests](.agents/skills/stacked-pull-requests/SKILL.md).
- Track and ship a build brief: [ship-from-brief](.agents/skills/ship-from-brief/SKILL.md).
- Review a blog post with a four-reviewer panel: [blog-review](.agents/skills/blog-review/SKILL.md).
- Write a blog post from finished work: [blog-from-work](.agents/skills/blog-from-work/SKILL.md).
- Audit a UI diff for token, Lumen, focus and scope violations: [design-guard](.agents/skills/design-guard/SKILL.md).
- Turn a brain dump into a reviewed plan in Ergon: [dump-to-plan](.agents/skills/dump-to-plan/SKILL.md).
- Build in a sandbox lab, then promote to production: [lab-promote](.agents/skills/lab-promote/SKILL.md).
- Know which other agents are running and claim paths and ports: [agent-radar](.agents/skills/agent-radar/SKILL.md).
- Compact a long thread into a durable handoff, then finish with the host's real compact command: [organic-compact](.agents/skills/organic-compact/SKILL.md).

For files matching the `paths` in [design-backbone](.agents/rules/design-backbone.md),
[subagent-card-lab](.agents/rules/subagent-card-lab.md) or [release-notes](.agents/rules/release-notes.md),
read and follow the matching rules before editing. Always follow
[host-preview-services](.agents/rules/host-preview-services.md) (systemd `:3000` / auto-update).
`.agents/rules/` is routed here explicitly; do not assume tools automatically discover it.

## Commands

```bash
bun install                 # dependencies
bun dev                     # dev server (Turbopack) on :3000
bun run lint:check          # ESLint, CI-style, no auto-fix
bun run lint                # ESLint with --fix
bun run test                # unit + integration
bun run test:unit           # unit only — fastest useful signal
bun run test:integration
bun run test:e2e            # Playwright; needs E2E_CLERK_* for signed-in flows
bun run build               # Next.js production build (also builds morph-physics)
```

Run `bun run lint:check` and `bun run test:unit` before handing work back. CI runs tests on
PRs to `main`; changes under `llm/morph-physics/` trigger a separate workflow. In a git worktree,
run them through a `node_modules` symlink to the main checkout (see Boundaries). If the lockfiles
differ, say the checks weren't run.

Test scripts print failures and a summary only; console output from the code under test is
silenced. When a failure shows no cause, rerun just that file with `--verbose`
(`bun run test:unit tests/unit/foo.test.ts --verbose`). A path or a substring of one narrows the
run; `-t "name"` filters by test name.

## Structure

| Path | Holds |
|------|-------|
| `app/` | Next.js App Router routes and API handlers |
| `components/` | Shared UI, including `components/chat/gen-ui/` blocks |
| `lib/` | Domain logic — `lib/llm/`, `lib/memory/`, `lib/speak/`, `lib/schemas/` |
| `hooks/` | Client hooks (e.g. `hooks/use-realtime-voice.ts`) |
| `tests/` | `unit/`, `integration/`, `e2e/`, plus shared `helpers/` and `fixtures/` |
| `content/dev-docs/` | In-app developer docs served at `/dev/docs` |
| `llm/` | Shippable packages (`@organic-llm/morph-physics`) |

## Style

- Design values come from the token system, not literals: spacing, gap, inset, size, radius,
  color, type and timing use `@theme` primitives, `lib/design-tokens/`, the Tailwind scale already
  in use, and the shared timing modules. Never hard-code `px`/`rem`/hex, in sandbox prototypes too.
  When a request needs a value no token provides, ask the user whether to change a token or add
  one; see [design-backbone](.agents/rules/design-backbone.md) rules 8-9.
- Keyboard focus follows [Focus feedback](docs/design/focus-feedback.md): use Lumen or clear
  surface/text feedback instead of default focus rings. Never remove focus visibility.

- Match the surrounding file — its naming, comment density, and idioms — over any general
  convention. Read a neighbour before adding a pattern.
- Reuse established application patterns and design principles before introducing another
  solution to the same problem. Depart only for a concrete requirement the existing pattern
  cannot satisfy, and explain why. When a limitation warrants a different approach, first
  assess whether the shared pattern should be improved or reworked for all its consumers.
  Avoid parallel implementations; follow the existing approval rules for architectural changes.
- Timing and animation constants live next to the effect, not inline in components. Docs record
  the *why* and the approved range.
- Tests use Bun's runner with the preloads already wired in `scripts/run-tests.ts`, which the
  `test*` scripts call. Run tests through `bun run test*`, never a bare `bun test` or
  `bun scripts/run-tests.ts`. Put shared setup in `tests/helpers/`.

## Boundaries

**Always**

- Commit and push completed task changes to the task branch. Stage only files and changes
  that belong to the task. If the user requests local-only work, follow that instruction.
- Route Organic LLM code changes through a PR the user reviews before they reach `develop`
  or `main`. Prefer updating an existing related PR over creating additional PRs.
- Keep implementation work in sync with Ergon throughout the task, not only when the user
  requests tracking or incremental delivery. Before starting, read the relevant issue brief;
  search for an existing issue before creating one for substantive work. Reuse the current
  task's issue for small related changes rather than filing a ticket for every edit.
- Keep the Ergon issue's state accurate and record meaningful progress, decisions, blockers,
  and scope changes as they happen. At handoff, summarize changes, validation results (or
  what could not be run), remaining work, and branch/PR/preview links when available.
  Leave work awaiting review in the appropriate review state; do not mark it Done merely
  because implementation is finished. Keep sensitive details out of public artifacts.
- If Ergon is unavailable, continue safe local work and disclose what remains unsynced;
  never claim an update succeeded without confirmation.
- When the user requests incremental PR delivery, follow [`pr-checkpoints`](.agents/skills/pr-checkpoints/SKILL.md) for working preview checkpoints, Ergon tracking, and the final demo/review handoff.
- When creating or updating a PR whose work has a visual aspect (UI, layout, motion, copy the
  user sees), attach screenshots to the PR description: before/after for changes, light and dark
  or mobile and desktop where it matters. Refresh them when later pushes change the visuals.
  Use synthetic content only — the repo is public, so no real user data, tokens, or private
  URLs in an image. Capture from a server that is already running; if none is, ask before
  starting one, or say the screenshots could not be taken.
- Read [`docs/hub/README.md`](docs/hub/README.md) before product or feature-spec work, and
  follow its [maintenance protocol](docs/hub/maintenance-protocol.md) when you decide something.
- Follow [`docs/design/README.md`](docs/design/README.md) for anything the user sees or feels.
- Sensitivity-check every doc you write. **This repository is public.**
- Write guides you produce for the user (lab guides, implementation walkthroughs, how-tos) to
  the private hub (`organic-llm-hub/`, e.g. `organic-llm-hub/design/`), not this repo, unless
  the user says otherwise. Refer to code there by repo path, not relative link.
- Add a release note file with every change to shipped code, in the same PR and without being
  asked. The owner never writes them. See [release-notes](.agents/skills/release-notes/SKILL.md).

**Ask first**

- New dependencies.
- A design value no token provides: whether to change a token or add one, before writing it.
- Fundamental or architectural changes: root providers and layouts, rendering or caching
  strategy, auth wiring, data loading, persistence, or anything most of the app depends on.
  These need the user's explicit approval before any code. Request it with a proposal in
  `organic-llm-hub/decisions/` (`YYYYMMDD-<topic>-proposed.md`, **Status: Proposed**): the
  problem, the solution, a concise why, and its impacts (performance, security, behaviour,
  code touched, rollback). Then stop and wait for the decision.
- Creating Notion resources. Routine Ergon issue creation and updates for implementation
  work follow the tracking requirements above and do not require separate approval.
- Bumping the major version — see `.agents/skills/app-semver/SKILL.md`.
- Starting a server — `bun dev`, `bun start`, `next start`, or anything else that listens on a
  port. Start one only when the user asks; one may already be running (the preview checkout
  serves :3000).

**Never**

- Stop, disable, restart, mask, kill, or rewrite `organic-llm.service`,
  `organic-llm-update.timer` / `organic-llm-update.service`, or any other process that owns
  **:3000**, without **two** explicit confirmations from the owner in the same thread. One
  request is not enough — ask again and wait. See
  [host-preview-services](.agents/rules/host-preview-services.md).
- Commit secrets, or anything from `.handover/`, `.context/`, `.private/`, `.local-profile.md`.
  All are gitignored and hold material that must not reach a public repo.
- Put strategy, roadmap, or competitive analysis in `docs/`. That belongs in `organic-llm-hub/`.
- Duplicate hub canon across docs, skills, or adapters. Link instead.
- Treat `docs/speak-page-architecture.md` or `docs/speak-page-workflow.md` as current — both
  describe the superseded pre-Realtime TTS pipeline.
- Resolve an open question by assumption. Record it; close it with the user.
- Build in a git worktree, or give one its own `node_modules` or `.next`, installed or copied.
  Organic LLM builds only in the main checkout.
  - Allowed: a `node_modules` symlink to the main checkout's, which takes no extra space, when
    the worktree's `bun.lock` matches the main checkout's. Remove the link when you're done.
  - Anything else needs an explicit, one-off approval from the owner for a named worktree and
    task. It doesn't carry over to other worktrees or later tasks. Remove what it allowed when
    that task is done.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
