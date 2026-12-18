import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import * as clerk from "@clerk/nextjs";
import * as navigation from "next/navigation";
import { act, cleanup } from "@testing-library/react";
import { StrictMode } from "react";

import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";

import { OrderedSandboxCards } from "@/app/sandbox/_components/ordered-sandbox-cards";
import { SandboxVisitTracker } from "@/app/sandbox/_components/sandbox-visit-tracker";
import { PrototypeGalleryTiers } from "@/app/sandbox/prototypes/_components/prototype-gallery-tiers";
import {
  getPrototypeHref,
  getPrototypeTiers,
  prototypes,
} from "@/app/sandbox/prototypes/_config/prototypes";
import { PrototypesSidebarNav } from "@/components/sidebar/prototypes-sidebar-nav";
import { rankPrototypes } from "@/lib/prototypes/ranking";
import {
  parseSandboxVisit,
  SANDBOX_VISIT_VISIBLE_MS,
  sandboxVisitStorageKey,
} from "@/lib/sandbox/visits";

const owner = "owner";
const { library } = getPrototypeTiers();
const prototypeHref = getPrototypeHref(library.at(-1)!.slug);
let pathname: string;
let userId: string;
let visibility: DocumentVisibilityState;
let restore: (() => void)[];

beforeEach(() => {
  pathname = prototypeHref;
  userId = owner;
  visibility = "hidden";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  window.localStorage.clear();
  jest.useFakeTimers();
  restore = [
    mockModulePreservingReal("@clerk/nextjs", clerk, { useAuth: (() => ({ userId })) as never }),
    mockModulePreservingReal("next/navigation", navigation, { usePathname: () => pathname }),
  ];
});

afterEach(() => {
  cleanup();
  for (const reset of restore.reverse()) reset();
  window.localStorage.clear();
  Reflect.deleteProperty(document, "visibilityState");
  jest.useRealTimers();
});

const advance = (time: number) =>
  act(() => {
    jest.advanceTimersByTime(time);
  });

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

function readVisit(href: string) {
  return parseSandboxVisit(window.localStorage.getItem(sandboxVisitStorageKey(owner, href)));
}

test("foreground navigation counts once through StrictMode, rerenders and a rapid remount", () => {
  const tracker = () => (
    <StrictMode>
      <SandboxVisitTracker />
    </StrictMode>
  );
  const view = render(tracker());

  advance(SANDBOX_VISIT_VISIBLE_MS * 2);
  expect(readVisit(prototypeHref)).toBeUndefined();
  setVisibility("visible");
  advance(SANDBOX_VISIT_VISIBLE_MS - 1);
  expect(readVisit(prototypeHref)).toBeUndefined();
  setVisibility("hidden");
  setVisibility("visible");
  advance(SANDBOX_VISIT_VISIBLE_MS);
  expect(readVisit(prototypeHref)?.count).toBe(1);

  pathname = `${prototypeHref}/nested-id`;
  view.rerender(tracker());
  advance(10 * 60_000);
  expect(readVisit(prototypeHref)?.count).toBe(1);

  pathname = "/sandbox/platform";
  view.rerender(tracker());
  advance(SANDBOX_VISIT_VISIBLE_MS);
  expect(readVisit(pathname)?.count).toBe(1);
  view.unmount();
  render(tracker());
  advance(SANDBOX_VISIT_VISIBLE_MS);
  expect(readVisit(pathname)?.count).toBe(1);
});

test("a prototype visit promotes the same card in the gallery and sidebar across a remount", () => {
  const ranked = rankPrototypes(prototypes, getPrototypeHref);
  const gallery = () => (
    <PrototypeGalleryTiers
      headings={{ flagship: "Flagship", featured: "In rotation", library: "Library" }}
    />
  );
  const sidebar = () => <PrototypesSidebarNav prototypes={ranked} />;
  const hrefs = (view: ReturnType<typeof render>) =>
    Array.from(view.container.querySelectorAll("a"), (link) => link.getAttribute("href"));
  const originalGallery = render(gallery());
  const originalSidebar = render(sidebar());
  const catalog = hrefs(originalGallery);

  expect(catalog.at(-1)).toBe(prototypeHref);
  expect(hrefs(originalSidebar)).toEqual(ranked.map(({ href }) => href));
  setVisibility("visible");
  render(<SandboxVisitTracker />);
  advance(SANDBOX_VISIT_VISIBLE_MS);
  expect(hrefs(originalGallery)).toEqual([prototypeHref, ...catalog.slice(0, -1)]);
  expect(hrefs(originalSidebar)[0]).toBe(prototypeHref);
  expect(originalSidebar.getByText("1 visit")).toBeTruthy();
  originalGallery.unmount();

  const reopened = render(gallery());

  expect(hrefs(reopened)[0]).toBe(prototypeHref);
  userId = "another";
  reopened.rerender(gallery());
  expect(hrefs(reopened)).toEqual(catalog);
});

test("the gateway reorders its cards after viewing a listed destination", () => {
  const cards = [
    { href: "/sandbox/arcadia", content: "Arcadia" },
    { href: "/sandbox/platform", content: "Platform" },
  ];
  const view = render(<OrderedSandboxCards cards={cards} />);

  expect(view.container.textContent).toBe("ArcadiaPlatform");
  pathname = "/sandbox/platform";
  setVisibility("visible");
  render(<SandboxVisitTracker />);
  advance(SANDBOX_VISIT_VISIBLE_MS);
  expect(view.container.textContent).toBe("PlatformArcadia");
});
