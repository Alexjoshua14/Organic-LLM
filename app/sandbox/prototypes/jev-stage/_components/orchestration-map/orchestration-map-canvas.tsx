"use client";

/* R3F intrinsics carry Three props that eslint-plugin-react does not recognize. */
/* eslint-disable react/no-unknown-property */

import type { ExpeditionPalette } from "./orchestration-map-theme";
import type { ExpeditionParty, PartyMember } from "./orchestration-party";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrthographicCamera } from "@react-three/drei";

import {
  ORCHESTRATION_CELL_SPAN,
  ORCHESTRATION_FRAME_MS,
  ORCHESTRATION_FRUSTUM,
  ORCHESTRATION_MAX_DPR,
} from "./orchestration-map-motion";
import { readExpeditionPalette } from "./orchestration-map-theme";
import styles from "./orchestration-map.module.css";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { cn } from "@/lib/utils";

function cellToWorld(cell: PartyMember["cell"]): [number, number, number] {
  return [cell.col * ORCHESTRATION_CELL_SPAN, 0.02, cell.row * ORCHESTRATION_CELL_SPAN];
}

function Ground({ palette }: { palette: ExpeditionPalette }) {
  const tiles = useMemo(() => {
    const cells: { key: string; position: [number, number, number] }[] = [];

    for (let col = -3; col <= 3; col += 1) {
      for (let row = -3; row <= 3; row += 1) {
        cells.push({
          key: `${col}:${row}`,
          position: [col * ORCHESTRATION_CELL_SPAN, 0, row * ORCHESTRATION_CELL_SPAN],
        });
      }
    }

    return cells;
  }, []);

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0]} receiveShadow>
        <planeGeometry args={[ORCHESTRATION_CELL_SPAN * 8, ORCHESTRATION_CELL_SPAN * 8]} />
        <meshStandardMaterial color={palette.fog} roughness={1} metalness={0} />
      </mesh>
      {tiles.map((tile) => (
        <mesh key={tile.key} position={tile.position} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[ORCHESTRATION_CELL_SPAN * 0.92, ORCHESTRATION_CELL_SPAN * 0.92]} />
          <meshStandardMaterial
            color={palette.ground}
            roughness={0.92}
            metalness={0.05}
            transparent
            opacity={0.92}
          />
        </mesh>
      ))}
    </group>
  );
}

function HandoffPath({
  from,
  to,
  palette,
  urgent,
}: {
  from: PartyMember;
  to: PartyMember;
  palette: ExpeditionPalette;
  urgent?: boolean;
}) {
  const start = cellToWorld(from.cell);
  const end = cellToWorld(to.cell);
  const mid: [number, number, number] = [(start[0] + end[0]) / 2, 0.08, (start[2] + end[2]) / 2];
  const length = Math.hypot(end[0] - start[0], end[2] - start[2]) || 0.01;
  const angle = Math.atan2(end[0] - start[0], end[2] - start[2]);

  return (
    <mesh position={mid} rotation={[0, angle, 0]}>
      <boxGeometry args={[0.045, 0.02, length]} />
      <meshStandardMaterial
        color={urgent ? palette.danger : palette.path}
        emissive={urgent ? palette.danger : palette.accent}
        emissiveIntensity={urgent ? 0.35 : 0.15}
        roughness={0.6}
      />
    </mesh>
  );
}

function AgentMarker({
  member,
  focused,
  onFocus,
  palette,
}: {
  member: PartyMember;
  focused: boolean;
  onFocus: (id: string) => void;
  palette: ExpeditionPalette;
}) {
  const position = cellToWorld(member.cell);
  const pad = member.needsInput ? palette.danger : palette.fog;

  return (
    <group position={position}>
      <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.42, 24]} />
        <meshStandardMaterial color={pad} transparent opacity={0.28} />
      </mesh>
      <Html center distanceFactor={6.5} zIndexRange={[20, 0]} style={{ pointerEvents: "auto" }}>
        <button
          type="button"
          className={cn(styles.markerHtml, "organic-focus organic-lumen-interactive")}
          data-focused={focused ? "true" : undefined}
          data-needs-input={member.needsInput ? "true" : undefined}
          aria-label={`${member.name}: ${member.statusLabel}`}
          aria-pressed={focused}
          onClick={() => onFocus(member.id)}
        >
          <OrganicAgentMark
            className="size-10"
            seed={member.seed}
            state={member.markState}
            label={`${member.name} mark`}
          />
          <span className="max-w-24 truncate text-xs font-semibold">{member.name}</span>
          <span className="max-w-28 truncate text-xs text-muted-foreground">
            {member.statusLabel}
          </span>
        </button>
      </Html>
    </group>
  );
}

function SceneBody({
  party,
  focusedId,
  onFocus,
  palette,
  paused,
}: {
  party: ExpeditionParty;
  focusedId: string | null;
  onFocus: (id: string) => void;
  palette: ExpeditionPalette;
  paused: boolean;
}) {
  const last = useRef(0);
  const byId = useMemo(() => new Map(party.members.map((m) => [m.id, m])), [party.members]);

  useFrame((state) => {
    if (paused) {
      state.invalidate();

      return;
    }
    const now = state.clock.elapsedTime * 1000;

    if (now - last.current < ORCHESTRATION_FRAME_MS) return;
    last.current = now;
    state.invalidate();
  });

  return (
    <>
      <color attach="background" args={[palette.fog]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[4, 8, 3]} intensity={0.85} />
      <Ground palette={palette} />
      {party.handoffs.map((hand) => {
        const from = byId.get(hand.fromId);
        const to = byId.get(hand.toId);

        if (!from || !to || from.id === to.id) return null;

        return (
          <HandoffPath
            key={hand.id}
            from={from}
            to={to}
            palette={palette}
            urgent={to.needsInput || to.markState === "blocked"}
          />
        );
      })}
      {party.members.map((member) => (
        <AgentMarker
          key={member.id}
          member={member}
          focused={focusedId === member.id}
          onFocus={onFocus}
          palette={palette}
        />
      ))}
    </>
  );
}

export default function OrchestrationMapCanvas({
  party,
  focusedId,
  onFocus,
  onContextLost,
}: {
  party: ExpeditionParty;
  focusedId: string | null;
  onFocus: (id: string) => void;
  onContextLost: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [palette, setPalette] = useState(() => readExpeditionPalette());
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const sync = () => setPalette(readExpeditionPalette(host.current));

    sync();
    const observer = new MutationObserver(sync);

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPaused(reduced.matches || document.hidden);

    sync();
    reduced.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);

    return () => {
      reduced.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return (
    <div ref={host} className={styles.canvasHost}>
      <Canvas
        dpr={[1, ORCHESTRATION_MAX_DPR]}
        frameloop="demand"
        gl={{
          antialias: true,
          alpha: true,
          powerPreference: "low-power",
          failIfMajorPerformanceCaveat: true,
        }}
        onCreated={({ gl }) => {
          const canvas = gl.domElement;
          const lost = (event: Event) => {
            event.preventDefault();
            onContextLost();
          };

          canvas.addEventListener("webglcontextlost", lost, false);
        }}
        orthographic
        camera={{
          position: [6.5, 7.5, 6.5],
          zoom: 42,
          near: 0.1,
          far: 80,
        }}
      >
        <OrthographicCamera
          makeDefault
          position={[6.5, 7.5, 6.5]}
          zoom={42}
          near={0.1}
          far={80}
          left={-ORCHESTRATION_FRUSTUM}
          right={ORCHESTRATION_FRUSTUM}
          top={ORCHESTRATION_FRUSTUM}
          bottom={-ORCHESTRATION_FRUSTUM}
        />
        <SceneBody
          party={party}
          focusedId={focusedId}
          onFocus={onFocus}
          palette={palette}
          paused={paused}
        />
      </Canvas>
    </div>
  );
}
