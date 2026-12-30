# Contributing to Organic LLM

Thanks for your interest. Organic LLM is a full-stack AI app and design lab — chat, memory, rabbit-hole research, sandbox experiments, and shippable packages under `llm/`.

## Explore first (no API keys)

The fastest way to understand the product:

- **Hosted app** — [organic.coalescencelabs.app](https://organic.coalescencelabs.app)
- **Local preview** — after `bun dev`, open `/showcase`, `/blog`, `/dev/docs`, or `/good-news?preview=1` (no `.env.local` required)

Signed-in flows (`/chat`, `/rabbitholes`, `/sandbox`) need Clerk, Supabase, and optional AI/memory services — see [README — Running locally](./README.md#running-locally).

## Prerequisites

- **Node.js** 20.19+, 22.12+, or 24+ — jsdom relies on `require(esm)`; `engines` pins 22.x for Vercel
- **[Bun](https://bun.sh)** (package manager and test runner)

## Setup

```bash
git clone https://github.com/alexjoshua14/organic-llm.git
cd organic-llm
bun install
```

For the full stack locally:

```bash
cp .env.example .env.local
# Fill in Clerk, Supabase, and any optional keys you need — names only in .env.example
bun dev
```

Schema snippets live in [`docs/migrations/`](./docs/migrations/). Regenerate Supabase types with `bun run supabase:types` after `supabase link`.

For Clerk profile sync on sign-up, run `bun run dev:full` (ngrok tunnel to `/api/webhooks/clerk`) — see [README — Running locally](./README.md#running-locally). Health checks: `/status` when env is configured.

## Development commands

```bash
bun run lint:check    # ESLint (CI-style; no auto-fix)
bun run lint          # ESLint with --fix
bun run test          # unit + integration (Bun)
bun run test:unit     # unit only
bun run test:integration
bun run test:e2e      # Playwright (E2E_CLERK_* for signed-in flows)
bun run build         # Next.js production build (also builds morph-physics)
```

`bun run test` and its variants print failures and a summary only, with console output from the
code under test silenced. Add `--verbose` (or set `TEST_VERBOSE=1`) to restore it and list passing
tests: `bun run test:unit tests/unit/foo.test.ts --verbose`. A path or a substring of one narrows the
run; `-t "name"` filters by test name. The scripts live in `scripts/run-tests.ts`.

Polling for DOM changes: use `waitUntil` and `waitForElement` from `tests/helpers/wait.ts`, not
`waitFor(() => expect(element)...)`, `waitFor(() => getByRole(...))` or `findByRole`. Every failed
poll of those builds an error that prints the DOM. Bun takes 1–3 s to format a jsdom element for a
failed `expect(el).toBeNull()` and a missed `getByRole` takes 70–400 ms on the Pi, so a 1 s `waitFor`
times out on its first failed poll. Assert on a boolean (`waitUntil(() => !view.queryByRole("dialog"))`)
and don't raise a timeout to hide a slow poll.

jsdom drops its computed styles on every DOM change, and a role query recomputes them for each
ancestor (about 1.7 ms per element on the Pi). In a test that changes the DOM many times, find the
controls once before the loop, or by label, instead of by role after each change. Mount only the
pages under test where a component offers it (`GenUiLabShell`'s `pages`).

CI runs tests on PRs to `develop` and `main` with `TEST_VERBOSE=1`. Changes under
`llm/morph-physics/` trigger a separate workflow.

Run `bun run test:arcadia-speed` on an idle machine with Playwright Chromium installed.
The [Arcadia load budget](docs/perf-journeys.md#arcadia-load-budget) warns on PRs into
`develop` and fails the check on PRs into `main`.

## Where to read architecture

Start at **[docs/INDEX.md](./docs/INDEX.md)** — thread persistence, context assembly, chat tools, Arcadia, encryption, and module READMEs.

**In-app developer docs** — [/dev/docs](https://organic.coalescencelabs.app/dev/docs) (local: `http://localhost:3000/dev/docs`). Markdown sources in [`content/dev-docs/`](./content/dev-docs/); registry in [`lib/dev-docs/registry.ts`](./lib/dev-docs/registry.ts).

High-signal entry points:

| Topic | Doc |
|-------|-----|
| Noesis (topic explore) | [/dev/docs/noesis](https://organic.coalescencelabs.app/dev/docs/noesis) |
| Composer prefs & Auto model | [/dev/docs/composer-preferences](https://organic.coalescencelabs.app/dev/docs/composer-preferences) |
| Chat context & summaries | [thread-session-architecture](./docs/thread-session-architecture.md), [context-building](./docs/architecture/context-building.md) |
| Assistant tools | [chat-tools](./docs/chat-tools.md) |
| Memory layer contract | [lib/memory/README.md](./lib/memory/README.md) |

## Code boundaries

Keep changes scoped and respect existing layers:

- **Memory** — App and UI code must use [`lib/memory/operations.ts`](./lib/memory/operations.ts), not [`lib/memory/store.ts`](./lib/memory/store.ts) directly. The store is server-only, no auth, no rate limits; operations enforce identity, limits, and schema validation.
- **Server-only** — Modules marked `server-only` (crypto, memory, many API helpers) must not be imported from client components.
- **Identity** — Resolve user ids on the server (Clerk → Supabase). Do not trust client-supplied `userId` except where explicitly validated (e.g. memory delete by id).
- **Sandbox** — Experiments under `app/sandbox/` may break; stable ideas should graduate into main routes or `/showcase`.

Match surrounding style: TypeScript, existing naming, minimal diffs. Run `bun run lint:check` and `bun run test` before opening a PR.

## Pull requests

1. Branch from **`develop`** (active integration branch).
2. Keep PRs focused — one concern per change when possible.
3. **Never commit secrets** — use `.env.local` only; see [SECURITY.md](./SECURITY.md).
4. Do not commit `supabase/.temp/`, `test-results/`, or local profile overrides (see `.gitignore`).
5. Run `bun run lint:check` and `bun run test`; add or update tests when behavior changes.
6. Describe what changed and how you verified it.

## Security

Report vulnerabilities privately — do not open public issues with exploit details. See **[SECURITY.md](./SECURITY.md)**.

## License

By contributing, you agree your contributions are licensed under the same terms as the code you modify:

- **Application** (root repo): [MIT](./LICENSE)
- **`llm/morph-physics`**: [Apache-2.0](./llm/morph-physics/LICENSE)
