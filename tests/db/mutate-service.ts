/** Preload for service-mutants.ts: applies one source change as the module loads. No file is written. */
import { mock } from "bun:test";

const { file, find, replacement } = JSON.parse(process.env.GITHUB_MUTANT!) as Record<string, string>;

mock.module("server-only", () => ({}));
Bun.plugin({
  name: "github-mutant",
  setup(build) {
    build.onLoad({ filter: new RegExp(`${file.replaceAll(".", "\\.")}$`) }, async ({ path }) => {
      const source = await Bun.file(path).text();

      if (source.split(find).length !== 2) throw new Error(`mutant must match ${file} exactly once: ${find}`);

      return { contents: source.replace(find, () => replacement), loader: "ts" };
    });
  },
});
