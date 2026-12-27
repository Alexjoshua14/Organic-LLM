---
paths:
  - "app/**"
  - "components/**"
  - "content/**"
  - "data/**"
  - "hooks/**"
  - "lib/**"
  - "public/**"
  - "styles/**"
  - "llm/**"
  - "config/**"
  - "providers/**"
  - "contexts/**"
  - "types/**"
  - "package.json"
  - "next.config.js"
  - "proxy.ts"
  - "middleware.ts"
---

# Release note with every shipped change

If you change any of these files, add one new `release-notes/<slug>-<8 hex>.json` to the same PR
before you hand it back. Do it without being asked; the owner never writes these. The format and the
check are in [`.agents/skills/release-notes/SKILL.md`](.agents/skills/release-notes/SKILL.md).

- Add a new file. Never edit a note that is already on `develop`, and never use a shared changelog.
- Notes are public: plain words, no private data.
