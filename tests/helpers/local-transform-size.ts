/**
 * Low-cost, repeatable local transform-size probe (esbuild, packages external).
 * Test/evidence only for COA-910 — not a production runtime path.
 *
 * Uses the transitive `esbuild` already present via the toolchain; no new dependency.
 */
import * as esbuild from "esbuild";

const emptyCssPlugin: esbuild.Plugin = {
  name: "empty-css",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
  },
};

const EXTERNAL = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "next",
  "next/*",
  "@ai-sdk/*",
  "ai",
  "framer-motion",
  "lucide-react",
  "sonner",
  "@organic-llm/*",
  "@clerk/*",
  "zustand",
  "zod",
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
  "@radix-ui/*",
];

/** Bundled ESM byte length of `entry` with CSS stubbed and packages external. */
export async function measureLocalTransformSize(entry: string): Promise<number> {
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    target: "es2022",
    logLevel: "silent",
    plugins: [emptyCssPlugin],
    packages: "external",
    external: EXTERNAL,
  });

  return result.outputFiles.reduce((sum, file) => sum + file.contents.length, 0);
}
