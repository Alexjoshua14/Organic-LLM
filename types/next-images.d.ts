// Static image imports (`import hero from "./hero.webp"`). Next writes this same reference into
// next-env.d.ts, but that file is gitignored and only exists after `next dev` or `next build`, so a
// fresh checkout or worktree failed `tsc --noEmit` on every image import.
/// <reference types="next/image-types/global" />
