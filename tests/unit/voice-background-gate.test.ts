import { describe, expect, test } from "bun:test";

import { WakeGate } from "../../public/audio/speak-background.js";

const SIZE = 480;
const silence = new Float32Array(SIZE);
const pause = Array<Float32Array>(100).fill(silence);

// Synthetic source with a stable fundamental and changing harmonics. No recorded voices.
function phrase(pitch = 150, gain = 0.12, harmonics = [2, 7, 4, 12, 6]) {
  return harmonics.flatMap((harmonic) =>
    Array.from({ length: 8 }, () =>
      Float32Array.from({ length: SIZE }, (_, sample) => {
        const angle = (2 * Math.PI * pitch * sample) / 24_000;
        return gain * (Math.sin(angle) + 0.75 * Math.sin(harmonic * angle));
      })
    )
  );
}

function rig() {
  const events: string[] = [];
  const gate = new WakeGate((type: string) => events.push(type));
  const feed = (frames: Float32Array[]) =>
    frames.map((frame) => gate.push(frame)).filter((frame) => frame !== undefined);

  return { gate, events, feed };
}

describe("device-local acoustic gate", () => {
  test("silence, clicks, hiss and a noisy attack on a steady tone cannot teach a phrase", () => {
    const { events, feed } = rig();
    let seed = 17;
    const hiss = Array.from({ length: 50 }, () =>
      Float32Array.from({ length: SIZE }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return 0.15 * (seed / 2 ** 32 - 0.5);
      })
    );
    const tone = Float32Array.from({ length: SIZE }, (_, i) => 0.1 * Math.sin((i * Math.PI) / 60));
    expect(
      feed([
        ...pause,
        tone,
        ...pause,
        ...hiss,
        ...pause,
        ...hiss.slice(0, 2),
        ...Array<Float32Array>(43).fill(tone),
        ...pause,
      ])
    ).toEqual([]);
    expect(events).not.toContain("ready");
    expect(events).toContain("retry");
  });

  test("teaching and rejected speech stay local, then a quieter match replays in order and drains", () => {
    const { events, feed } = rig();
    expect(feed([...phrase(), ...pause])).toEqual([]);
    expect(events).toEqual(["ready"]);
    expect(
      feed([...phrase(250), ...pause, ...phrase(150, 0.1, [9, 10, 9, 11, 14]), ...pause])
    ).toEqual([]);
    expect(events).toEqual(["ready", "rejected", "rejected"]);
    const request = [...phrase(150, 0.055), ...phrase(200)];
    const output = feed([...request, ...pause]);
    expect(events.slice(-2)).toEqual(["accepted", "closed"]);
    expect(output.slice(0, request.length).every((frame, i) => frame === request[i])).toBe(true);
    expect(output.length).toBe(request.length + 32);
    expect(output.slice(request.length).every((frame) => frame === silence)).toBe(true);
    expect(feed([...phrase(250), ...pause])).toEqual([]);
  });

  test("mute discards queued audio and a partial match without forgetting the taught phrase", () => {
    const { gate, events, feed } = rig();
    feed([...phrase(), ...pause, ...phrase()]);
    expect(events).toContain("accepted");
    gate.reset();
    expect(feed([...pause, ...phrase().slice(0, 20)])).toEqual([]);
    gate.reset();
    expect(feed([...phrase().slice(20), ...pause])).toEqual([]);
    expect(feed([...phrase(), ...pause]).length).toBeGreaterThan(0);
    expect(events.filter((type) => type === "accepted")).toHaveLength(2);
  });

  test("sustained audio has a hard turn limit and never becomes an unbounded recording", () => {
    const { events, feed } = rig();
    feed([...phrase(), ...pause]);
    const sustained = Array<Float32Array>(1800).fill(phrase(250)[0]);
    const output = feed([...phrase(), ...sustained, ...pause]);
    expect(output).toHaveLength(1500);
    expect(events.filter((type) => type === "closed")).toHaveLength(1);
    expect(feed([...phrase(), ...pause]).length).toBeGreaterThan(0);
  });
});
