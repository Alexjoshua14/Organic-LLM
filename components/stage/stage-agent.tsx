"use client";

import type { ComponentPropsWithoutRef, ReactNode } from "react";
import type { AgentDotState, OrganicAgentProps } from "@/components/agents/organic-agent";
import type { StageRect } from "@/lib/stage/schema";

import { OrganicAgent } from "@/components/agents/organic-agent";
import { STAGE_AGENT_RECT } from "@/lib/stage/schema";
import { stageCellStyle } from "@/lib/stage/frame";

export function StageAgent({
  status,
  state,
  onFocus,
  rect = STAGE_AGENT_RECT,
  hero,
  material,
  message,
  renderStatus,
  buttonProps,
}: {
  status: string;
  state: AgentDotState;
  onFocus: () => void;
  rect?: StageRect;
  /** Speak's center size; otherwise Stage's CSS sizes the mark. */
  hero?: boolean;
  material?: OrganicAgentProps["material"];
  message?: ReactNode;
  renderStatus?: (status: string) => ReactNode;
  /** Extra attributes for Organic's button, such as a lab's Lumen activity. */
  buttonProps?: Omit<ComponentPropsWithoutRef<"button">, "className" | "onClick" | "type">;
}) {
  return (
    <div className="stage-agent" data-agent-id="organic" style={stageCellStyle(rect)}>
      <button
        {...buttonProps}
        aria-label="Talk to Organic"
        className="stage-agent-button"
        type="button"
        onClick={onFocus}
      >
        <OrganicAgent
          className="stage-agent-mark"
          material={material}
          size={hero ? "hero" : undefined}
          seed="organic-speak"
          state={state}
        />
      </button>
      <h1>Organic</h1>
      {message}
      {renderStatus?.(status) ??
        (message == null && (
          <p aria-live="polite" className="stage-agent-status">
            {status}
          </p>
        ))}
    </div>
  );
}
