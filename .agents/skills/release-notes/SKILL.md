---
name: release-notes
description: >-
  Adds the release note for a change to the shipped app: one new JSON file per
  change under release-notes/, written by the agent that made the change. Use on
  every commit or PR that touches app/, components/, lib/, hooks/, styles/ or
  other shipped code, without being asked, and when the "Release note" CI check
  fails or someone mentions release notes, a changelog or "what's new".
---

# Release notes

The owner never writes or edits release notes. The agent that makes a change adds its note in the
same PR. Each build then shows exactly the notes inside its own commit range.

## Add a note

Create one new file, `release-notes/<short-slug>-<8 hex characters>.json`. Get the characters from
`openssl rand -hex 4`, so two PRs never write the same file.

```json
{
  "title": "Search finds results in every category",
  "detail": "Type once and see matching tasks, models and tools together. Pick a tab to narrow them down.",
  "path": "components/sandbox/platform-explorer.tsx"
}
```

- `title`: what the user can now do or notice, up to 80 characters.
- `detail`: one or two plain sentences, up to 280 characters.
- `path`: a shipped file this PR changes. It ties the note to the diff, and a note whose path isn't
  in the diff is rejected.

Write one note per user-visible change, not per commit. A change nobody will notice still needs one
short, honest note ("Internal cleanup of …"). Notes are public: no private data, names, links,
ticket contents or roadmap.

## Rules

- Only add files. Never edit, rename or delete a note that is already on `develop`. While a PR is
  open, its own notes can still be rewritten.
- Never write a shared changelog file. It would conflict on every PR.
- Bump the version as [app-semver](../app-semver/SKILL.md) says. The note doesn't name a version:
  the build works that out from the commits.

## Check it

```bash
bun scripts/release-notes.ts check origin/develop
```

Commit first; it compares commits, not the working tree. CI runs the same check as "Release note".

## How a build picks its notes

`bun run build` reads git history once and saves the notes and commits between versions in
`.release-notes.json` (ignored by git). [`identity.ts`](../../../lib/release-notes/identity.ts)
then compares that file with the running deployment's own revision. If they disagree, or the
history was cut short, the page says the notes are unavailable or incomplete.

The catalog follows the first parent of the built commit. A version ends at the last commit
before the next version change, or at the build itself. Rolling back restores that build's
catalog. Add the note and version bump alongside the code so previews can verify its path.
Only the verified portion of a shallow checkout is available. Historical summaries must cite
real excerpts from commits in the selected range, including on cache hits.

Local development has no immutable revision. A combined preview exported without Git can verify
its admin inventory against the worker's synthetic revision, but lacks the history needed for
public comparisons. Never substitute a branch tip, a single included PR or the admin inventory.

## Which tools load this by themselves

| Tool | How it is triggered | Limit |
|---|---|---|
| Claude Code | `.claude/rules/release-notes.md` when it reads a shipped file, and this skill's description | Tried December 2026: planned a note unprompted |
| Cursor | `.cursor/rules/release-notes.mdc` when a shipped file is in context | Signed out during validation. The rule needs project rules enabled |
| Codex | `AGENTS.md`, read at the start of a session | Tried December 2026: planned a note unprompted. No matching by path, so it depends on the instruction being followed |
| Antigravity | Shared `.agents/skills` directory and legacy `.agent/skills/release-notes` link | Disabled during validation. Skill selection remains unverified |
| Other agents | `AGENTS.md` where supported | Tools without project instruction support rely on CI |

No tool can guarantee that a model follows its instructions. The CI check covers what they miss.
