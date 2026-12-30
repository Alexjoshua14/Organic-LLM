// Only replace the host router and account/server boundaries. Actual route components,
// editors, save queue and encrypted localStorage are the production modules.
export const strataNavigation: Bun.BunPlugin = {
  name: "local-strata-navigation",
  setup(build) {
    build.onResolve({ filter: /^next\/(link|navigation)$/ }, (args) => ({
      path: args.path,
      namespace: "local-strata",
    }));
    build.onLoad({ filter: /.*/, namespace: "local-strata" }, ({ path }) => ({
      contents:
        path === "next/link"
          ? `export default function Link({href, onNavigate, prefetch, ...props}) {
          return <a {...props} href={"#" + href} onClick={onNavigate} />;
        }`
          : `const router = { push(href) { location.hash = href; }, replace() {}, refresh() {}, back() {}, prefetch() {} };
        export const useRouter = () => router;
        export const usePathname = () => location.hash.slice(1);
        export const useSearchParams = () => new URLSearchParams(location.search);
        export const useParams = () => ({});
        export const redirect = () => {}, notFound = () => {};`,
      loader: "jsx",
    }));
  },
};

export const strataWorkBrowser: Bun.BunPlugin = {
  name: "synthetic-account",
  setup(build) {
    build.onLoad({ filter: /\/hooks\/use-gateway-visibility\.ts$/ }, () => ({
      contents:
        "export const useGatewayVisibility = () => ({visible:true}); export const GatewayVisibilityProvider = ({children}) => children;",
      loader: "js",
    }));
    // Only the synthetic reply replaces the live assistant session. It uses the
    // same message action, dialog and open-page context as a normal response.
    build.onLoad({ filter: /\/strata\/_components\/StrataAssistantPanel\.tsx$/ }, () => ({
      contents: `import {ChatMessage} from "@/components/chat/chat-message";
        export const StrataAssistantPanel = () => <ChatMessage canCapture chatId="page-thread"
          message={{id:"response",role:"assistant",parts:[{type:"text",text:"Turn the darker side toward the window."}]}} />;`,
      loader: "jsx",
      resolveDir: process.cwd(),
    }));
    build.onLoad({ filter: /\/strata\/actions\.ts$/ }, () => ({
      contents: `export const saveStrataChangesAction = async (changes) =>
          changes.pageId.endsWith("000008")
            ? (await fetch("/fixture/page",{method:"POST",body:JSON.stringify(changes)})).json()
            : ({revision:changes.baseRevision+1,conflict:false});
        export const createAndOpenStrataPageAction = async () => undefined;
        export const openStrataAssistantAction = async () => null;`,
      loader: "js",
    }));
    build.onLoad({ filter: /\/strata\/capture-actions\.ts$/ }, () => ({
      contents: `export const captureTargetsAction = async () => ({synced:true,ownerId:"00000000-0000-4000-8000-000000000001",pages:[]});
        export const openCaptureTargetAction = async (input) =>
          (await fetch("/fixture/page",{method:"PUT",body:JSON.stringify(input)})).json();`,
      loader: "js",
    }));
  },
};
