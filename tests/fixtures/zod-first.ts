import { z } from "zod";

/**
 * Import this before the app in a fixture that bundles the whole Chat. Bun wraps zod lazily there
 * and leaves out the call that starts it before the AI SDK builds its schemas. A plain
 * `import "zod"` is dropped as side-effect free, so this holds a reference to it.
 */
(globalThis as { __fixtureZod?: unknown }).__fixtureZod = z;
