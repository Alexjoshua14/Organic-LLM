import "server-only";

import type { CoreInputScope } from "./scopes";

import { cookies } from "next/headers";

import {
  CORE_INPUT_COOKIE_NAME,
  decodeSettingsCookie,
  resolveArcadiaMultiagentDefault,
  resolveCookieSettings,
} from "./settings-cookie";

/** Request-local only: the cookie is a display hint, never an authorization source. */
export async function readCoreInputInitialSettings(scope: CoreInputScope) {
  const cookieStore = await cookies();

  return resolveCookieSettings(
    decodeSettingsCookie(cookieStore.get(CORE_INPUT_COOKIE_NAME)?.value),
    scope
  );
}

/** The persistent Arcadia shell uses both flags from the same display cookie. */
export async function readArcadiaLayoutSettings() {
  const cookieStore = await cookies();
  const cookie = decodeSettingsCookie(cookieStore.get(CORE_INPUT_COOKIE_NAME)?.value);

  return {
    defaultMultitaskView: resolveArcadiaMultiagentDefault(cookie),
    initialClassicComposer: cookie?.classicArcadiaComposer ?? false,
  };
}

/**
 * The user's Arcadia Multiagent default (Quick Settings), mirrored into the settings cookie so a
 * new thread and the first server render can honour it. A display preference, not authorization.
 */
export async function readArcadiaMultiagentDefault(): Promise<boolean> {
  return (await readArcadiaLayoutSettings()).defaultMultitaskView;
}
