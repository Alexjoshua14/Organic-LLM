import type { PartyMember } from "./orchestration-party";

type Cell = { col: number; row: number };

// The DOM markers, SVG paths and orthographic surface all share these world coordinates.
// Opposing pairs leave room for the names at the centre and the edges of a phone.
const stations = [
  { col: 2, row: -2 },
  { col: -3, row: -1 },
  { col: 1, row: 3 },
  { col: -2, row: 2 },
  { col: -1, row: -3 },
  { col: 3, row: 1 },
] as const;

export const MAX_FIELD_AGENTS = 1 + stations.length;
export const FIELD_SPAN = 8;
export const FIELD_ASPECT = 8 / 5;

export function projectCell({ col, row }: Cell) {
  return {
    x: 50 + (50 * (col - row)) / FIELD_SPAN,
    y: 50 + (50 * (col + row)) / FIELD_SPAN,
  };
}

/** Keep the whole party selectable. Overflow uses the roster, never stacked hit targets. */
export function expeditionStations(members: readonly PartyMember[], focusId: string | null) {
  const origin = members.find((member) => member.role === "organic");
  const rest = members.filter((member) => member !== origin);
  const visible = rest.slice(0, stations.length);
  const focus = rest.find((member) => member.id === focusId);

  if (focus && !visible.includes(focus)) visible[visible.length - 1] = focus;

  return [
    ...(origin ? [{ member: origin, cell: { col: 0, row: 0 } }] : []),
    ...visible.map((member, index) => ({ member, cell: stations[index]! })),
  ].map(({ member, cell }) => ({ member, cell, point: projectCell(cell) }));
}

// Tiered outer edge. An identical inset on the fallback keeps the changeover quiet.
export const TERRAIN = Array.from({ length: 49 }, (_, index) => {
  const col = (index % 7) - 3;
  const row = Math.floor(index / 7) - 3;
  const edge = Math.max(Math.abs(col), Math.abs(row));

  return {
    col,
    row,
    height: 0.26 + (3 - edge) * 0.04 + ((col + row + 6) % 3) * 0.055,
    point: projectCell({ col, row }),
  };
});
