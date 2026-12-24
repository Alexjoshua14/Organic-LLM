/**
 * Bundles a browser test fixture that imports app components. Next-only modules the browser
 * fixture can't run are stubbed: `next/font/*` returns an empty font (class and variable names).
 * Component CSS imports are dropped; the spec serves the compiled app CSS itself
 * (tests/fixtures/build-app-css.ts), as Next would.
 * Give a third path to keep CSS modules: their class names work and their rules are written there.
 * Server action files (`"use server"`) become functions that throw, so no fixture reaches a server.
 * Usage: bun tests/fixtures/build-browser-fixture.ts <entry.tsx> <outfile.js> [modules.css]
 */
const [entry, outfile, modulesOutfile] = process.argv.slice(2);

if (!entry || !outfile)
  throw new Error("usage: build-browser-fixture.ts <entry> <outfile> [modules.css]");

const result = await Bun.build({
  entrypoints: [entry],
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "drop-css-imports",
      setup(build) {
        build.onLoad({ filter: modulesOutfile ? /(?<!\.module)\.css$/ : /\.css$/ }, () => ({
          contents: "",
          loader: "js",
        }));
      },
    },
    {
      name: "server-action-stub",
      setup(build) {
        build.onLoad({ filter: /\/actions\.ts$/ }, async ({ path }) => {
          const source = await Bun.file(path).text();

          if (!/^\s*["']use server["']/.test(source)) return { contents: source, loader: "ts" };
          const names = [...source.matchAll(/^export async function (\w+)/gm)].map((m) => m[1]);

          return {
            contents: names
              .map((n) => `export async function ${n}() { throw new Error("No server: ${n}"); }`)
              .join("\n"),
            loader: "js",
          };
        });
      },
    },
    {
      name: "next-font-stub",
      setup(build) {
        build.onResolve({ filter: /^next\/font\// }, (args) => ({
          path: args.path,
          namespace: "next-font-stub",
        }));
        build.onLoad({ filter: /.*/, namespace: "next-font-stub" }, () => ({
          contents:
            "const font = () => ({ className: '', variable: '', style: {} });\n" +
            "export default font;\n" +
            "export const Fira_Code = font, Inter = font, Commissioner = font;",
          loader: "js",
        }));
      },
    },
  ],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
await Bun.write(outfile, await result.outputs.find((o) => o.kind === "entry-point")!.text());
if (modulesOutfile) {
  const sheets = result.outputs.filter((o) => o.path.endsWith(".css"));

  await Bun.write(modulesOutfile, (await Promise.all(sheets.map((o) => o.text()))).join("\n"));
}
