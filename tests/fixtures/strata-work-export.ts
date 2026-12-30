/**
 * bun tests/fixtures/strata-work-export.ts /absolute/path/to/trial.html
 * Bundle only the offline component trial. No .next directory, env data, port,
 * third party scripts, remote fonts or production build.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { gzipSync } from "node:zlib";

const output = process.argv[2];
if (!output || !isAbsolute(output) || !output.endsWith(".html"))
  throw new Error("Choose an unused absolute .html output path");
const directory = mkdtempSync(join(tmpdir(), "organic-device-trial-"));
const options = {
  env: { PATH: process.env.PATH, HOME: process.env.HOME },
  stdio: "inherit",
} as const;
try {
  const script = join(directory, "trial.js");
  const sheet = join(directory, "trial.css");
  const imports = join(directory, "imports.json");
  execFileSync(
    "bun",
    [
      "--no-env-file",
      "tests/fixtures/build-browser-fixture.ts",
      "tests/fixtures/strata-work-trial.tsx",
      script,
      imports,
    ],
    options
  );
  const sheets = JSON.parse(readFileSync(imports, "utf8")) as string[];
  execFileSync(
    "bun",
    ["--no-env-file", "tests/fixtures/build-app-css.ts", sheet, ...sheets],
    options
  );
  const assets = [script, sheet].map((path) => gzipSync(readFileSync(path)).toString("base64"));
  const fonts = ["Light", "Regular", "Medium", "Bold"]
    .map((name, i) => {
      const data = readFileSync(`public/fonts/Satoshi-${name}.woff2`, "base64");
      return `@font-face{font-family:Satoshi;font-weight:${[300, 400, 500, 700][i]};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
    })
    .join("\n");
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Organic · Device trial</title>
<style id="app"></style>
<style>${fonts}body{--font-satoshi:Satoshi}</style>
</head>
<body class="bg-background font-theme-satoshi text-foreground antialiased">
<div id="root">Opening the offline trial…</div>
<script type="module">
async function unpack(data) {
  const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}
try {
  const [js,css]=await Promise.all(${JSON.stringify(assets)}.map(unpack));
  document.getElementById("app").textContent=css;
  const url=URL.createObjectURL(new Blob([js],{type:"text/javascript"}));
  try {await import(url);} finally {URL.revokeObjectURL(url);}
} catch (error) {
  document.getElementById("root").textContent="Couldn’t open this copy. Download the HTML file and open it directly in a current browser with device storage enabled.";
  throw error;
}
</script>
</body></html>`;
  writeFileSync(output, html, { flag: "wx", mode: 0o600 });
} finally {
  rmSync(directory, { recursive: true, force: true });
}
