import { type Artifact, type Study, StudySchema } from "./document";

// Paint samples are the user's artwork. Generate a fresh pair of complementary
// grounds around one shared swatch, independently of the app's theme.
function paint(hue: number, saturation: number, lightness: number) {
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const byte = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    const channel = lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));

    return Math.round(channel * 255)
      .toString(16)
      .padStart(2, "0");
  };

  return `#${byte(0)}${byte(8)}${byte(4)}`;
}

export function paintPair(hue = Math.random() * 360) {
  return { left: paint(hue, 0.62, 0.28), right: paint(hue + 180, 0.83, 0.74) };
}

export function blankArtifact(kind: Artifact["kind"]): Artifact {
  if (kind === "note") return { kind, note: { title: "", body: "" } };
  if (kind === "recipe") {
    return { kind, recipe: { title: "", ingredients: [{ name: "" }], steps: [""] } };
  }
  const hue = Math.random() * 360;

  return {
    kind,
    study: {
      title: "One color, two ways",
      notes: "",
      size: 34,
      center: paint(hue + 150, 0.84, 0.56),
      ...paintPair(hue),
    },
  };
}

/** Shared geometry for the interactive proof and exported, script-free artwork. */
export function studyRects(study: Study, joined = false) {
  const { left, right, center, size } = StudySchema.parse(study);
  const inset = (100 - size) / 2;

  return [
    { x: 0, y: 0, width: 100, height: 100, fill: left },
    { x: 100, y: 0, width: 100, height: 100, fill: right },
    { x: inset, y: inset, width: joined ? size + 100 : size, height: size, fill: center },
    ...(joined ? [] : [{ x: 100 + inset, y: inset, width: size, height: size, fill: center }]),
  ];
}

export function studySvg(study: Study) {
  const rects = studyRects(study).map(
    ({ x, y, width, height, fill }) =>
      `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${rects.join("")}</svg>`;
}

export function suggestedSeconds(step: string) {
  const matches = [
    ...step.matchAll(/\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi),
  ];
  const [match] = matches;

  // Never propose the second half of a fraction, range or compound duration.
  if (!match || matches.length !== 1 || /[\d/–-]\s*$|\bto\s*$/i.test(step.slice(0, match.index)))
    return;
  const factor = { h: 3600, m: 60, s: 1 }[match[2]!.toLowerCase()[0]!];
  const result = Math.round(Number(match[1]) * (factor ?? 1));

  return result >= 1 && result <= MAX_TIMER_SECONDS ? result : undefined;
}

export const MAX_TIMER_SECONDS = 24 * 60 * 60;
export function timerLabel(ms: number) {
  const total = Math.ceil(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);

  return `${hours ? hours + ":" : ""}${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}
