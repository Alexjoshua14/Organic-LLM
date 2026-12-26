import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup } from "@testing-library/react";

import { installBrowserMedia } from "../helpers/browser-media";
import { render } from "../helpers/render";

import {
  dismissPrototypeAboutChip,
  type PrototypeAboutChipId,
} from "@/lib/sandbox/prototype-about-dismiss-storage";

mock.module("@/hooks/use-is-admin", () => ({ useIsAdmin: () => false }));

const { PrototypeAboutPanel } = await import("@/components/sandbox/PrototypeAboutPanel");
const CHIPS: PrototypeAboutChipId[] = ["needs-input", "what-is-this"];
let restoreMedia: () => void;

beforeEach(() => {
  restoreMedia = installBrowserMedia();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  restoreMedia();
});

test("a chip dismissed earlier leaves the header button in place", () => {
  for (const chip of CHIPS) dismissPrototypeAboutChip(localStorage, chip);
  const view = render(<PrototypeAboutPanel slug="core-input" />);

  expect(view.getByRole("button", { name: "About this prototype" })).toBeTruthy();
});

test("a dismissed floating chip stays away on pages without a header button", () => {
  for (const chip of CHIPS) dismissPrototypeAboutChip(localStorage, chip);
  const view = render(<PrototypeAboutPanel slug="session-glyphs" />);

  expect(view.queryAllByRole("button")).toHaveLength(0);
});
