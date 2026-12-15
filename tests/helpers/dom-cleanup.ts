import { afterEach } from "bun:test";
import { cleanup } from "@testing-library/react";

/**
 * Unmount every Testing Library render after every test, in every file.
 *
 * Testing Library registers this itself when it is first imported, but Bun evaluates a module once
 * per process, so the hook lands only in whichever test file imported it first. Every other file
 * that did not call `cleanup()` itself left its rendered trees in the one shared JSDOM document.
 * They piled up across the run, and each later `getByRole` walked all of them: the Gen UI Lab
 * tests took 7-8s in the full suite against well under a second alone.
 *
 * A hook registered from a preload applies to every test file. Calling `cleanup()` twice is safe,
 * so files that already clean up keep working unchanged.
 */
export function registerDomCleanup(): void {
  afterEach(() => {
    cleanup();
  });
}
