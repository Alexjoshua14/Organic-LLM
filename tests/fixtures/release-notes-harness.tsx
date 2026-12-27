import { createRoot } from "react-dom/client";

import { ReleaseNotesClient } from "@/app/release-notes/_components/ReleaseNotesClient";

const params = new URLSearchParams(location.search);
const currentSha = "a".repeat(40);
const previousSha = "b".repeat(40);
const versions = [
  { version: "1.2.0", sha: currentSha },
  { version: "1.1.0", sha: previousSha },
];

window.fetch = async (url) => {
  if (params.has("unavailable")) {
    return Response.json({ message: "Release notes are unavailable for this build. Its revision could not be verified." }, { status: 503 });
  }
  return Response.json({
    buildId: params.has("redeployed") && String(url).includes("?") ? "different" : "",
    versions,
    currentVersion: "1.2.0",
    currentSha,
    previousVersion: "1.1.0",
    previousSha,
    result: String(url).includes("?") ? {
      status: "ok",
      cached: false,
      payload: {
        fromSha: previousSha,
        toSha: params.has("stale") ? "c".repeat(40) : currentSha,
        fromVersion: "1.1.0",
        toVersion: "1.2.0",
        commitCount: 2,
        notes: {
          headline: "Changes in v1.2.0",
          summary: "Two updates are included in this build.",
          highlights: [
            { title: "Find saved chats", detail: "Filter your chat list by title to revisit a conversation." },
            { title: "Keep your place", detail: "Opening a reference keeps your reading position in the article." },
          ],
        },
      },
    } : undefined,
  });
};

createRoot(document.getElementById("root")!).render(<ReleaseNotesClient />);
