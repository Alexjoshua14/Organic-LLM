"use client";

import { MemoryLens } from "./memory-lens";

/** Keep the original entry point on the same revision-aware management view as Settings. */
export const MemoryContainer = () => <MemoryLens paginate />;
