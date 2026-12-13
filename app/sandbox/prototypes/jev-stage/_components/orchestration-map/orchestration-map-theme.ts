import { cssColorToRgba } from "@/lib/background/liquid-chrome-mirror";

export type ExpeditionPalette = {
  ground: [number, number, number];
  groundEdge: [number, number, number];
  accent: [number, number, number];
};

const FALLBACK: ExpeditionPalette = {
  ground: [0.12, 0.14, 0.18],
  groundEdge: [0.18, 0.2, 0.26],
  accent: [0.55, 0.72, 0.9],
};

function readVar(style: CSSStyleDeclaration, name: string): [number, number, number] | null {
  const raw = style.getPropertyValue(name).trim();

  if (!raw) return null;
  const rgba = cssColorToRgba(raw);

  if (rgba[3] <= 0) return null;

  return [rgba[0], rgba[1], rgba[2]];
}

/**
 * Map materials follow the live theme tokens on `document.documentElement`.
 * Falls back only when the token cannot be resolved (tests / no DOM).
 */
export function readExpeditionPalette(root: Element | null = null): ExpeditionPalette {
  if (typeof window === "undefined") return FALLBACK;

  const el = root ?? document.documentElement;
  const style = getComputedStyle(el);

  return {
    ground: readVar(style, "--card") ?? readVar(style, "--background") ?? FALLBACK.ground,
    groundEdge: readVar(style, "--border") ?? FALLBACK.groundEdge,
    accent: readVar(style, "--accent") ?? FALLBACK.accent,
  };
}

/** Prefer a two-dimensional map when WebGL, motion, or device power says so. */
export function preferExpeditionFallback(): boolean {
  if (typeof window === "undefined") return true;

  if (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    !("WebGL2RenderingContext" in window)
  )
    return true;

  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;

  if (connection?.saveData) return true;
  if (connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g") return true;

  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency;

  if (typeof memory === "number" && memory > 0 && memory <= 2) return true;
  if (typeof cores === "number" && cores > 0 && cores <= 2) return true;

  return false;
}
