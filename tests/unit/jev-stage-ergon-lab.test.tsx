import { expect, spyOn, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { ErgonReplayLab } from "@/app/sandbox/prototypes/jev-stage/ergon/ergon-replay-lab";
import { render } from "../helpers/render";

test("updates the card, retries evaluation and rejects duplicate delivery", async () => {
  const fetchSpy = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "Try again." }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ outcome: "quiet" }))
    .mockResolvedValueOnce(Response.json({ outcome: "notable", reply: "Verification is blocked." }));

  try {
    const view = render(<ErgonReplayLab />);
    const click = (name: string) => fireEvent.click(view.getByRole("button", { name }));

    click("Follow sample ticket");
    click("Replay timestamp change");
    expect(view.getByText("In Progress · Updated at 09:01")).toBeTruthy();
    expect(await view.findByText("Try again.")).toBeTruthy();

    click("Replay same delivery");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    click("Retry heartbeat");
    expect(await view.findByText("Quiet. The main model stayed asleep.")).toBeTruthy();

    click("Replay blocker");
    expect(view.getByText("Blocked · Updated at 09:02")).toBeTruthy();
    expect(await view.findByText("Verification is blocked.")).toBeTruthy();

    click("Replay same delivery");
    expect(view.getByText("Duplicate delivery ignored. No new model call.")).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  } finally {
    cleanup();
    fetchSpy.mockRestore();
  }
});
