/** Opt-in heavier dots and lighter cover for Speak and other hero surfaces. */
export const ORGANIC_HERO_DOT_WEIGHT = 1.8;
/** Frosted underlay (px) that blurs the page behind the hero agent mark. */
export const ORGANIC_HERO_UNDERLAY_BLUR = 28;
export const ORGANIC_HERO_GLASS = {
  idle: { opacity: 0.12, brightness: 1 },
  working: { opacity: 0.12, brightness: 1.1 },
  waiting: { opacity: 0.15, brightness: 1 },
  blocked: { opacity: 0.1, brightness: 1.1 },
  complete: { opacity: 0.12, brightness: 1 },
} as const;

export const ORGANIC_HERO_MARK = {
  dotWeight: ORGANIC_HERO_DOT_WEIGHT,
  underlayBlur: ORGANIC_HERO_UNDERLAY_BLUR,
  glassByState: ORGANIC_HERO_GLASS,
} as const;
