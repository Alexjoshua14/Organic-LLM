/**
 * Surfaces listed in Guide → Start here, in sidebar order. Separate from `EXPERIENCE_SURFACES`,
 * which drives the public blog: adding a surface here must not create a blog page, and the Guide
 * links into the app, not to articles.
 *
 * `href` for thread-creating routes (`/chat`, `/sandbox/arcadia`) must be rendered with
 * `threadEntryPrefetch(href)` so a prefetch never creates a thread.
 */
export type GuideSurface = {
  id: string;
  label: string;
  /** A few words: what you would open it for. */
  summary: string;
  href: string;
  /** Unfinished surfaces whose routes are admin-only. */
  adminOnly?: boolean;
};

export const GUIDE_SURFACES: GuideSurface[] = [
  {
    id: "chat",
    label: "Chat",
    summary: "Everyday conversations.",
    href: "/chat",
  },
  {
    id: "arcadia",
    label: "Arcadia",
    summary: "Quick tasks, with a team of agents.",
    href: "/sandbox/arcadia",
  },
  {
    id: "rabbit-holes",
    label: "Rabbit Holes",
    summary: "Cited research that branches.",
    href: "/rabbitholes/browse",
  },
  {
    id: "remy",
    label: "Remy",
    summary: "Meal plans and shopping lists.",
    href: "/remy",
  },
  {
    id: "ergon",
    label: "Ergon",
    summary: "A keyboard-first task list.",
    href: "/ergon",
  },
  {
    id: "speak",
    label: "Speak",
    summary: "Talk with Organic out loud.",
    href: "/speak",
  },
  {
    id: "noesis",
    label: "Noesis",
    summary: "Explore one topic in depth.",
    href: "/sandbox/topic-explore",
    adminOnly: true,
  },
  {
    id: "strata",
    label: "Strata",
    summary: "Rough notes into structure.",
    href: "/sandbox/prototypes/strata",
    adminOnly: true,
  },
  {
    id: "stage",
    label: "Stage",
    summary: "Think and make with Organic.",
    href: "/stage",
    adminOnly: true,
  },
];

export function guideSurfaces(options: { isAdmin: boolean }): GuideSurface[] {
  return GUIDE_SURFACES.filter((surface) => !surface.adminOnly || options.isAdmin);
}
