import { createRoot } from "react-dom/client";

import { GithubConnection } from "@/components/settings/connectors/GithubConnection";

/** The server puts the signed-in profile on the body, where Clerk would supply it in the app. */
createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-xl p-inset-lg">
    <GithubConnection accountId={document.body.dataset.account} />
  </main>
);
