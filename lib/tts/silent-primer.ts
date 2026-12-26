/**
 * Silent MP3 that `useTTS.prime()` plays inside the tap gesture to unlock the shared `<audio>`
 * element on iOS Safari.
 *
 * Built from bytes rather than pasted as a base64 literal: a truncated literal is easy to write and
 * impossible to spot by eye, and an invalid clip makes the element fire `error`.
 * Each frame is a valid MPEG1 Layer 3, 128 kbps, 44.1 kHz header followed by zeros, which decodes as
 * silence.
 */
const FRAME_BYTES = 417;
const FRAME_COUNT = 3;

function buildSilentMp3DataUrl(): string {
  const bytes = new Uint8Array(FRAME_BYTES * FRAME_COUNT);

  for (let frame = 0; frame < FRAME_COUNT; frame += 1) {
    bytes.set([0xff, 0xfb, 0x90, 0x00], frame * FRAME_BYTES);
  }

  let binary = "";

  for (const byte of bytes) binary += String.fromCharCode(byte);

  return `data:audio/mpeg;base64,${btoa(binary)}`;
}

export const SILENT_MP3 = buildSilentMp3DataUrl();
