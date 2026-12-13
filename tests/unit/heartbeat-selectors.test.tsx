import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, within } from "@testing-library/react";

import { HeartbeatSelectors } from "@/app/admin/heartbeats/_components/HeartbeatSelectors";
import {
  HEARTBEAT_RAW_RETENTION_HOURS,
  HEARTBEAT_STATUS_LABELS,
  HEARTBEAT_WINDOW_OPTIONS,
} from "@/lib/admin/heartbeat-telemetry";
import { render } from "../helpers/render";

afterEach(cleanup);

test("time window radios expose All time with Lumen focus and keyboard movement", () => {
  const onHoursChange = mock(() => {});
  const view = render(
    <HeartbeatSelectors
      hours="24"
      status="all"
      isValidating={false}
      untilLabel="Window ending now"
      onHoursChange={onHoursChange}
      onStatusChange={() => {}}
      onRefresh={() => {}}
    />
  );
  const group = within(view.getByRole("radiogroup", { name: "Time window" }));
  const options = group.getAllByRole("radio");

  expect(options.map((option) => option.textContent)).toEqual(
    HEARTBEAT_WINDOW_OPTIONS.map((option) => option.label)
  );
  expect(group.getByRole("radio", { name: /All time/ }).getAttribute("aria-checked")).toBe(
    "false"
  );
  expect(group.getByRole("radio", { name: /Last 24 hours/ }).getAttribute("aria-checked")).toBe(
    "true"
  );
  expect(group.getByRole("radio", { name: /All time/ }).className).toContain("organic-focus");
  expect(group.getByRole("radio", { name: /All time/ }).className).toContain(
    "organic-lumen-interactive"
  );

  fireEvent.click(group.getByRole("radio", { name: /All time/ }));
  expect(onHoursChange).toHaveBeenCalledWith(String(HEARTBEAT_RAW_RETENTION_HOURS));

  fireEvent.keyDown(view.getByRole("radiogroup", { name: "Time window" }), {
    key: "ArrowRight",
  });
  expect(onHoursChange).toHaveBeenCalledWith("168");
});

test("outcome picker keeps the prior status filter while the window changes", () => {
  const onHoursChange = mock(() => {});
  const onStatusChange = mock(() => {});
  const view = render(
    <HeartbeatSelectors
      hours="24"
      status="notable"
      isValidating={false}
      untilLabel=""
      onHoursChange={onHoursChange}
      onStatusChange={onStatusChange}
      onRefresh={() => {}}
    />
  );

  expect(
    view.getByRole("button", { name: `Outcome: ${HEARTBEAT_STATUS_LABELS.notable}` })
  ).toBeTruthy();
  fireEvent.click(view.getByRole("radio", { name: /Last 7 days/ }));
  expect(onHoursChange).toHaveBeenCalledWith("168");
  expect(onStatusChange).not.toHaveBeenCalled();
});
