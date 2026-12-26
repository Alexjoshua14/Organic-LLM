import { expect, spyOn, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { ErgonReplayLab } from "@/app/sandbox/prototypes/jev-stage/ergon/ergon-replay-lab";
import { render } from "../helpers/render";

test("updates the card, retries evaluation and rejects duplicate delivery", async () => {
  const fetchSpy = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "Try again." }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ outcome: "quiet" }))
    .mockResolvedValueOnce(
      Response.json({ outcome: "notable", reply: "Verification is blocked." })
    );

  try {
    const view = render(<ErgonReplayLab />);
    const click = (name: string) => fireEvent.click(view.getByText(name, { selector: "button" }));

    expect(view.getByText(/never sends updates to your threads/)).toBeTruthy();
    fireEvent.click(view.getByLabelText("Multiagent"));
    click("Follow sample ticket");
    expect(view.getByText("Simulating a Multiagent watch for DEMO-42.")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    click("Replay timestamp change");
    expect(view.getByText("In Progress · Updated at 09:01")).toBeTruthy();
    expect(await view.findByText("Try again.")).toBeTruthy();

    click("Replay same delivery");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    click("Retry heartbeat");
    expect(await view.findByText("Quiet. No sample reply needed.")).toBeTruthy();

    click("Replay blocker");
    expect(view.getByText("Blocked · Updated at 09:02")).toBeTruthy();
    expect(await view.findByText("Verification is blocked.")).toBeTruthy();
    expect(view.getByText("Multiagent · Sample reply")).toBeTruthy();

    click("Replay same delivery");
    expect(view.getByText("Duplicate delivery ignored. No new model call.")).toBeTruthy();
    click("Unfollow");
    expect(view.queryByText("Verification is blocked.")).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  } finally {
    cleanup();
    fetchSpy.mockRestore();
  }
});

test("selecting a live search result leaves the watch on the sample ticket", async () => {
  const issue = {
    id: "DEMO-7",
    title: "Verify the checklist",
    status: "Open",
    url: "https://ergon.example.com/issue/DEMO-7",
  };
  const fetchSpy = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ issues: [issue] }))
    .mockResolvedValueOnce(Response.json({ outcome: "quiet" }));

  try {
    const view = render(<ErgonReplayLab />);

    expect(view.getByText(/Only DEMO-42 can be followed here/)).toBeTruthy();
    fireEvent.change(view.getByLabelText("Ticket ID or keywords"), { target: { value: issue.id } });
    fireEvent.click(view.getByText("Search", { selector: "button" }));
    fireEvent.click(await view.findByText(/DEMO-7/, { selector: "button" }));
    expect(view.getByText("Open in Ergon", { selector: "a" }).getAttribute("href")).toBe(issue.url);

    fireEvent.click(view.getByText("Follow sample ticket", { selector: "button" }));
    fireEvent.click(view.getByText("Replay timestamp change", { selector: "button" }));
    expect(await view.findByText("Quiet. No sample reply needed.")).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/prototypes/jev-stage/ergon?query=DEMO-7");
    expect(JSON.parse(String(fetchSpy.mock.calls[1][1]?.body))).toEqual({
      scenario: "quiet",
      destination: "Jev Stage",
    });
  } finally {
    cleanup();
    fetchSpy.mockRestore();
  }
});
