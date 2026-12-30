import { join } from "node:path";

const packageRoot = join(import.meta.dir, "../../llm/");
const appReact = Bun.resolveSync("react", import.meta.dir);

// The app imports package sources directly. A standalone install in llm/design or
// llm/morph-physics must use the same hook dispatcher as the app's React DOM.
export const appReactPlugin: Bun.BunPlugin = {
  name: "app-react",
  setup(build) {
    build.onResolve({ filter: /^react$/ }, ({ importer }) => {
      if (importer.startsWith(packageRoot)) return { path: appReact };
    });
  },
};
