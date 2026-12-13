"use client";

import type { ReactNode } from "react";
import type { ExpeditionParty } from "./orchestration-party";

import { expeditionStations, FIELD_ASPECT, FIELD_SPAN, TERRAIN } from "./expedition-layout";
import styles from "./orchestration-map.module.css";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";

const DX = 50 / FIELD_SPAN;
const DY = DX / FIELD_ASPECT;
// The extruded front edges remain visible in the low-power illustration.
const DEPTH = (100 * Math.sqrt(1 - 1 / FIELD_ASPECT ** 2)) / (FIELD_SPAN * Math.SQRT2);
const DIAMOND = `M0 ${-DY}L${DX} 0L0 ${DY}L${-DX} 0Z`;

/** Controls have one home from first paint, including WebGL startup and context loss. */
export function ExpeditionField({
  party,
  focusedId,
  onFocus,
  children,
}: {
  party: ExpeditionParty;
  focusedId: string | null;
  onFocus: (id: string) => void;
  children?: ReactNode;
}) {
  const stations = expeditionStations(party.members, focusedId);
  const positions = new Map(stations.map((station) => [station.member.id, station.point]));
  const solo = stations.length === 1;

  return (
    <div
      className={styles.board}
      data-solo={solo || undefined}
      data-crowded={stations.length > 3 || undefined}
    >
      {children}
      <svg className={styles.routes} viewBox="0 0 100 62.5" aria-hidden="true">
        <g className={styles.edges}>
          {TERRAIN.filter((tile) => tile.col === 3 || tile.row === 3).map(
            ({ col, row, height, point }) => (
              <g
                key={col + ":" + row}
                transform={"translate(" + point.x + " " + point.y / FIELD_ASPECT + ")"}
              >
                {row === 3 && (
                  <path
                    d={
                      "M" +
                      -DX +
                      " 0l" +
                      DX +
                      " " +
                      DY +
                      "v" +
                      DEPTH * height +
                      "l" +
                      -DX +
                      " " +
                      -DY +
                      "Z"
                    }
                  />
                )}
                {col === 3 && (
                  <path
                    className={styles.side}
                    d={
                      "M0 " +
                      DY +
                      "l" +
                      DX +
                      " " +
                      -DY +
                      "v" +
                      DEPTH * height +
                      "l" +
                      -DX +
                      " " +
                      DY +
                      "Z"
                    }
                  />
                )}
              </g>
            )
          )}
        </g>
        <g className={styles.tiles}>
          {TERRAIN.map(({ col, row, point }) => (
            <path
              key={`${col}:${row}`}
              transform={`translate(${point.x} ${point.y / FIELD_ASPECT}) scale(.965)`}
              d={DIAMOND}
            />
          ))}
        </g>
        {party.handoffs.map((hand) => {
          const a = positions.get(hand.fromId);
          const b = positions.get(hand.toId);

          if (!a || !b || a === b) return null;
          const path = `M${a.x} ${a.y / FIELD_ASPECT} L${b.x} ${b.y / FIELD_ASPECT}`;

          return (
            <path
              key={hand.id}
              d={path}
              className={styles.route}
              data-active={
                stations.some(
                  ({ member }) => member.id === hand.toId && member.markState === "working"
                ) || undefined
              }
              data-selected={hand.toId === focusedId || hand.fromId === focusedId || undefined}
            />
          );
        })}
        {stations.map(({ member, point }) => (
          <g
            key={member.id}
            transform={`translate(${point.x} ${point.y / FIELD_ASPECT})`}
            className={styles.anchor}
            data-state={member.markState}
            data-selected={member.id === focusedId || solo || undefined}
          >
            <ellipse rx={DX} ry={DY} />
            {member.id === focusedId && <ellipse rx={DX * 1.24} ry={DY * 1.24} fill="none" />}
          </g>
        ))}
      </svg>
      {stations.map(({ member, point }) => (
        <div
          key={member.id}
          className={styles.station}
          style={{ left: `${point.x}%`, top: `${point.y}%` }}
        >
          <button
            type="button"
            className={styles.marker + " organic-focus organic-lumen-interactive"}
            data-state={member.markState}
            data-needs-input={member.needsInput || undefined}
            aria-pressed={member.id === focusedId}
            aria-label={`${member.name}, ${member.statusLabel}`}
            onClick={() => onFocus(member.id)}
          >
            <OrganicAgentMark
              className={styles.mark}
              seed={member.seed}
              state={member.markState}
              label={member.name}
            />
            <span className={styles.name}>{member.name}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
