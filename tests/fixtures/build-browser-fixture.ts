/**
 * Bundles a browser test fixture that imports app components. Next-only modules the browser
 * fixture can't run are stubbed: `next/font/*` returns an empty font (class and variable names),
 * `next/navigation` a no-op router, `@clerk/nextjs` a signed-out user with no provider, and
 * every export of a `"use server"` module an async no-op.
 * Component CSS imports are dropped; the spec serves the compiled app CSS itself
 * (tests/fixtures/build-app-css.ts), as Next would.
 * Usage: bun tests/fixtures/build-browser-fixture.ts <entry.tsx> <outfile.js>
 */
const [entry, outfile] = process.argv.slice(2);

if (!entry || !outfile) throw new Error("usage: build-browser-fixture.ts <entry> <outfile>");

const result = await Bun.build({
  entrypoints: [entry],
  target: "browser",
  // Next's Link checks optional router flags. No server environment belongs in a fixture.
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  plugins: [
    {
      name: "drop-css-imports",
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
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
    {
      // Next turns a "use server" module into calls to the server; here each export resolves
      // to nothing, so a component that imports a server action still bundles.
      name: "server-action-stubs",
      setup(build) {
        build.onLoad({ filter: /\.tsx?$/ }, async (args) => {
          if (args.path.includes("node_modules")) return undefined;
          const source = await Bun.file(args.path).text();

          if (!/^\s*["']use server["']/.test(source)) return undefined;
          const names = [
            ...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+(\w+)/g),
          ].map((match) => match[1]);

          return {
            contents: names.map((name) => `export const ${name} = async () => undefined;`).join("\n"),
            loader: "js",
          };
        });
      },
    },
    {
      name: "app-shell-stubs",
      setup(build) {
        build.onResolve({ filter: /^(next\/navigation|@clerk\/nextjs)$/ }, (args) => ({
          path: args.path,
          namespace: "app-shell-stub",
        }));
        build.onLoad({ filter: /.*/, namespace: "app-shell-stub" }, (args) => ({
          contents:
            args.path === "next/navigation"
              ? "const router = { push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} };\n" +
                "export const useRouter = () => router;\n" +
                "export const usePathname = () => '/';\n" +
                "export const useSearchParams = () => new URLSearchParams(window.location.search);\n" +
                "export const useParams = () => ({});\n" +
                "export const redirect = () => {};\nexport const notFound = () => {};"
              : "const signedOut = { isLoaded: true, isSignedIn: false, userId: null, user: null };\n" +
                "export const useUser = () => signedOut;\nexport const useAuth = () => signedOut;\n" +
                "export const useClerk = () => ({});\n" +
                "export const ClerkProvider = ({ children }) => children;\n" +
                "export const SignedIn = () => null;\nexport const SignedOut = ({ children }) => children;\n" +
                "export const UserButton = () => null;",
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
