"use client";

/* eslint-disable react/no-unknown-property -- Three.js intrinsic elements */
import type { ExpeditionPalette } from "./orchestration-map-theme";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Color, InstancedMesh, Matrix4, SRGBColorSpace } from "three";

import { FIELD_ASPECT, FIELD_SPAN, TERRAIN } from "./expedition-layout";
import { ORCHESTRATION_MAX_DPR } from "./orchestration-map-motion";
import { readExpeditionPalette } from "./orchestration-map-theme";
import styles from "./orchestration-map.module.css";

const ELEVATION = Math.asin(1 / FIELD_ASPECT);
const CAMERA_DISTANCE = 12;
const AXIS = (CAMERA_DISTANCE * Math.cos(ELEVATION)) / Math.SQRT2;
const materialColor = (rgb: ExpeditionPalette["ground"]) =>
  new Color().setRGB(...rgb, SRGBColorSpace);

function Terrain({
  palette,
  onReady,
  onContextLost,
}: {
  palette: ExpeditionPalette;
  onReady: () => void;
  onContextLost: () => void;
}) {
  const ref = useRef<InstancedMesh>(null);
  const shown = useRef(false);
  const { camera, size, invalidate, gl } = useThree();

  useEffect(() => {
    const canvas = gl.domElement;
    const lost = (event: Event) => {
      event.preventDefault();
      onContextLost();
    };

    canvas.addEventListener("webglcontextlost", lost);

    return () => canvas.removeEventListener("webglcontextlost", lost);
  }, [gl, onContextLost]);

  useLayoutEffect(() => {
    camera.zoom = size.width / (FIELD_SPAN * Math.SQRT2);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, invalidate]);

  useLayoutEffect(() => {
    const mesh = ref.current;

    if (!mesh) return;
    const top = materialColor(palette.ground);
    const edge = materialColor(palette.groundEdge);
    const accent = materialColor(palette.accent);
    const matrix = new Matrix4();

    TERRAIN.forEach(({ col, row, height }, index) => {
      matrix.makeScale(0.965, height, 0.965);
      matrix.setPosition(col, -height / 2, row);
      mesh.setMatrixAt(index, matrix);
      const distance = Math.hypot(col, row);

      mesh.setColorAt(
        index,
        top
          .clone()
          .lerp(edge, distance * 0.045)
          .lerp(accent, distance === 0 ? 0.3 : (5 - distance) * 0.025)
      );
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [palette, invalidate]);

  useFrame(() => {
    if (!shown.current) {
      shown.current = true;
      onReady();
    }
  });

  return (
    <>
      <ambientLight intensity={2.1} />
      <directionalLight position={[4, 10, -6]} intensity={1.2} />
      <instancedMesh ref={ref} args={[undefined, undefined, TERRAIN.length]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshLambertMaterial toneMapped={false} />
      </instancedMesh>
    </>
  );
}

/** Decoration only. Focus, hit testing, routes and live updates survive a lost context. */
export default function OrchestrationMapCanvas({ onContextLost }: { onContextLost: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [palette, setPalette] = useState(() => readExpeditionPalette());

  useEffect(() => {
    const sync = () => setPalette(readExpeditionPalette(host.current));

    sync();
    const observer = new MutationObserver(sync);

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={host} aria-hidden className={styles.canvasHost}>
      <Canvas
        dpr={[1, ORCHESTRATION_MAX_DPR]}
        frameloop="demand"
        flat
        gl={{
          antialias: true,
          alpha: true,
          powerPreference: "low-power",
          failIfMajorPerformanceCaveat: true,
        }}
        orthographic
        camera={{
          position: [AXIS, CAMERA_DISTANCE * Math.sin(ELEVATION), AXIS],
          near: 0.1,
          far: 40,
        }}
      >
        <Terrain
          palette={palette}
          onContextLost={onContextLost}
          onReady={() => {
            if (host.current) host.current.dataset.ready = "true";
          }}
        />
      </Canvas>
    </div>
  );
}
