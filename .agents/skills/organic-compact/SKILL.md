---
name: organic-compact
description: >-
  Compacts a long agent thread into a durable, secret-free continuation handoff, then finishes
  with the host's real native compact command when one exists. Trigger on /organic-compact,
  $organic-compact, or a standalone user message that is exactly "New thing." or "Different
  thought here." (ignore those phrases when quoted, fenced, or pasted inside larger instructions).
  Use when the owner wants a clean break, a smaller context window, or a recoverable checkpoint
  without losing identity, ticket/doc links, decisions, approval boundaries, live work, or the
  next action.
---

# Organic compact

Prepare a **concise durable handoff**, write a **local gitignored recovery pointer**, then finish
with the host's **documented native compact command**. Never invent a Compact tool. Never edit
home or global settings. Never paste transcripts or secrets into the handoff.

Trigger helpers (and false-positive rules) live in [`scripts/organic-compact.ts`](../../../scripts/organic-compact.ts).

## When this skill applies

Run it when the latest user turn matches a real trigger:

| Trigger | Matches |
|---|---|
| `/organic-compact` | Leading slash command (optional focus text after it) |
| `$organic-compact` | Leading `$` skill invoke (optional focus text after it) |
| `New thing.` | Entire trimmed message is exactly that phrase |
| `Different thought here.` | Entire trimmed message is exactly that phrase |

**Ignore** the same words when they appear only inside quotes, markdown fences, blockquotes, or
pasted multi-line instructions. Those are not requests to compact.

If the turn is not a trigger, do not run this skill.

## What to preserve

Keep only what a fresh turn needs to continue correctly:

1. **Agent identity** — who is acting (name/role in this thread), not a persona rewrite.
2. **Links** — messages, Ergon/GitHub tickets, PRs, docs, previews. Prefer URLs/paths over prose.
3. **Decisions and approval boundaries** — what was decided, what still needs the owner, and what
   this skill does **not** authorize (commits, servers, merges, paid APIs, global installs).
4. **Live / unfinished work** — branch, worktree, open PR, running jobs, claims, blockers.
5. **Next action** — one concrete step.

## What never goes in

- Full transcripts, tool dumps, or raw logs
- Secrets, tokens, cookies, `.env` values, pairing codes, passwords
- Private hostnames or credentials that must not reach a public PR
- Speculative history that is not needed for the next action

## Protocol

1. **Confirm the trigger** with the helper rules above (or the script). On a false positive, say
   you are not compacting and continue normally.
2. **Build the handoff** as a short checklist matching *What to preserve*. Keep it scannable.
3. **Write a recovery pointer** under the gitignored tree (already ignored in this repo):
   `.handover/organic-compact/<isolation-key>.md`
   - Isolation key = thread/session/conversation id when known; otherwise a local ephemeral key.
   - One file per key so concurrent threads do not overwrite each other.
   - Pointer contents: handoff body + absolute paths to the repo/worktree + branch name. No secrets.
4. **Show the handoff in chat** (same content). Point at the recovery file path for local resume.
5. **Finish natively** using only a real host command from the table below. Put the handoff focus
   into that command's optional instructions when the host supports them. If this environment has
   no documented native compact command you can actually offer, stop after the handoff and say
   exactly how the owner should finish on the host they are using — do **not** fake a tool call.

## Native finish (verified docs)

| Host | Documented command | How to finish |
|---|---|---|
| Claude Code | `/compact [instructions]` | After the handoff, tell the owner to run `/compact` with focus that keeps identity, links, decisions/approvals, live work, and next action ([Claude Code commands](https://code.claude.com/docs/en/commands)). |
| Codex | `/compact` | After the handoff, tell the owner to run `/compact` ([Codex best practices](https://learn.chatgpt.com/guides/best-practices)). Optional: restate the focus in the next user turn. |
| Cursor | `/summarize` (alias `/compress`) | After the handoff, tell the owner to run `/summarize` between turns ([Cursor slash commands](https://cursor.com/docs/cli/reference/slash-commands)). |
| Antigravity | `/compact [message]` | After the handoff, tell the owner to run leading `/compact` with focus text ([Antigravity `/compact`](https://antigravity.google/docs/commands/compact/)). |

Only a **leading** host compact/summarize command counts on hosts that document that rule. Do not
treat quoted examples or mid-sentence mentions as compaction.

## Recovery

- To resume after compact or a new chat: read `.handover/organic-compact/<isolation-key>.md` for
  **this** thread's key. Do not load another thread's pointer.
- If the pointer is missing, rebuild from ticket/PR/branch state and ask only when the next action
  is ambiguous.
- Leave `.handover/` local. It is gitignored on purpose.

## Adapters

Shared source: `.agents/skills/organic-compact/` (this file). Thin project adapters only:

- Claude Code: `.claude/skills/organic-compact` → symlink here
- Cursor: `.cursor/skills/organic-compact` → symlink here
- Antigravity: `.agents/skills` (native) and `.agent/skills/organic-compact` → symlink here
- Codex: `.agents/skills` (native); routed from `AGENTS.md`

Do not copy the skill body into tool folders. Do not install into `~` or other global skill roots
from this workflow.
