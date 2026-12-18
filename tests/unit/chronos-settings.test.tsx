import { expect, mock, test } from "bun:test";
import * as clerk from "@clerk/nextjs";
import * as clerkServer from "@clerk/nextjs/server";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";

import ChronosSettingsPage from "@/app/settings/chronos/page";
import { ChronosRepositoryPanel } from "@/app/settings/chronos/chronos-repository-panel";
import { mockModulePreservingReal } from "../helpers/module-mock";

const repository = "fixture/project";
const subject = "user_Fixture";
const token = "a".repeat(43);
const href = "https://chronos.test/repo/fixture/project";

test("Chronos Settings is off by default and the eligible page includes no bearer", async () => {
  const auth = mock(async () => ({ userId: subject }));
  const restoreServer = mockModulePreservingReal("@clerk/nextjs/server", clerkServer, {
    auth: auth as unknown as typeof clerkServer.auth,
  });
  const restoreClient = mockModulePreservingReal("@clerk/nextjs", clerk, {
    useAuth: (() => ({ userId: subject, sessionId: "session_fixture" })) as typeof clerk.useAuth,
  });
  const originalOrigin = process.env.CHRONOS_REPO_READ_ORIGIN;
  const originalGrant = process.env.CHRONOS_REPO_READ_GRANT;

  try {
    process.env.CHRONOS_REPO_READ_ORIGIN = "https://chronos.test";
    delete process.env.CHRONOS_REPO_READ_GRANT;

    await expect(ChronosSettingsPage()).rejects.toThrow();

    process.env.CHRONOS_REPO_READ_GRANT = JSON.stringify({
      subject,
      token,
      repository,
      repositoryId: 123,
      expiresAt: Date.now() + 60_000,
    });
    auth.mockResolvedValueOnce({ userId: "user_Other" });

    await expect(ChronosSettingsPage()).rejects.toThrow();

    const html = renderToStaticMarkup(await ChronosSettingsPage());

    expect(html).toContain("Read repository");
    expect(html).toContain("Open graph in Chronos");
    expect(html).toContain(href);
    expect(html).not.toContain(token);
  } finally {
    restoreClient();
    restoreServer();
    if (originalOrigin === undefined) delete process.env.CHRONOS_REPO_READ_ORIGIN;
    else process.env.CHRONOS_REPO_READ_ORIGIN = originalOrigin;
    if (originalGrant === undefined) delete process.env.CHRONOS_REPO_READ_GRANT;
    else process.env.CHRONOS_REPO_READ_GRANT = originalGrant;
  }
});

test("Chronos Settings reads on demand and clears the result across session changes", async () => {
  let userId = subject;
  let sessionId = "session_fixture";
  const restoreClient = mockModulePreservingReal("@clerk/nextjs", clerk, {
    useAuth: (() => ({ userId, sessionId })) as typeof clerk.useAuth,
  });
  const originalFetch = globalThis.fetch;
  const headSha = "b".repeat(40);
  const fetchSnapshot = mock(async () =>
    Response.json({ repository, repositoryId: 123, defaultBranch: "feature/graph", headSha })
  );

  globalThis.fetch = fetchSnapshot as unknown as typeof fetch;
  const panel = <ChronosRepositoryPanel ownerId={subject} repository={repository} href={href} />;
  const view = render(panel);

  try {
    expect(fetchSnapshot).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Read repository" }));
    await waitFor(() => expect(view.getByText(headSha)).toBeDefined());

    expect(fetchSnapshot).toHaveBeenCalledWith("/api/connectors/chronos/repository?repo=fixture%2Fproject", {
      cache: "no-store",
    });

    userId = "user_Other";
    sessionId = "session_other";
    view.rerender(<ChronosRepositoryPanel ownerId={subject} repository={repository} href={href} />);
    expect(view.queryByText(repository)).toBeNull();
    expect(view.queryByText(headSha)).toBeNull();

    userId = subject;
    sessionId = "session_new";
    view.rerender(<ChronosRepositoryPanel ownerId={subject} repository={repository} href={href} />);
    expect(view.queryByText(headSha)).toBeNull();
    expect(fetchSnapshot).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    globalThis.fetch = originalFetch;
    restoreClient();
  }
});
