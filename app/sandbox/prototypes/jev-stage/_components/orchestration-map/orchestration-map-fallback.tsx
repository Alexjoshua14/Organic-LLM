"use client";

import type { ExpeditionParty, PartyMember } from "./orchestration-party";

import styles from "./orchestration-map.module.css";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { cn } from "@/lib/utils";

function cellToPercent(cell: PartyMember["cell"]) {
  const x = 50 + cell.col * 12;
  const y = 50 + cell.row * 12;

  return {
    left: `${Math.min(88, Math.max(12, x))}%`,
    top: `${Math.min(88, Math.max(12, y))}%`,
  };
}

export function OrchestrationMapFallback({
  party,
  focusedId,
  onFocus,
}: {
  party: ExpeditionParty;
  focusedId: string | null;
  onFocus: (id: string) => void;
}) {
  const byId = new Map(party.members.map((member) => [member.id, member]));

  return (
    <div className={styles.fallbackHost}>
      <div className={styles.fallbackGrid}>
        <div aria-hidden className={styles.fallbackBoard}>
          {party.handoffs.map((hand) => {
            const from = byId.get(hand.fromId);
            const to = byId.get(hand.toId);

            if (!from || !to || from.id === to.id) return null;
            const a = cellToPercent(from.cell);
            const b = cellToPercent(to.cell);
            const x1 = Number.parseFloat(a.left);
            const y1 = Number.parseFloat(a.top);
            const x2 = Number.parseFloat(b.left);
            const y2 = Number.parseFloat(b.top);
            const dx = x2 - x1;
            const dy = y2 - y1;
            const length = Math.hypot(dx, dy);
            const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

            return (
              <span
                key={hand.id}
                className={styles.fallbackPath}
                style={{
                  left: a.left,
                  top: a.top,
                  width: `${length}%`,
                  transform: `rotate(${angle}deg)`,
                }}
              />
            );
          })}
          {party.members.map((member) => {
            const pos = cellToPercent(member.cell);

            return (
              <button
                key={member.id}
                type="button"
                className={cn(styles.fallbackToken, "organic-focus organic-lumen-interactive")}
                data-focused={focusedId === member.id ? "true" : undefined}
                data-needs-input={member.needsInput ? "true" : undefined}
                style={{ left: pos.left, top: pos.top }}
                aria-label={`${member.name}: ${member.statusLabel}`}
                aria-pressed={focusedId === member.id}
                onClick={() => onFocus(member.id)}
              >
                <OrganicAgentMark
                  className="size-10"
                  seed={member.seed}
                  state={member.markState}
                  label={`${member.name} mark`}
                />
                <span className="max-w-20 truncate text-xs font-semibold">{member.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
