"use client";

import { useEffect } from "react";

import { backfillArcadiaMultiagentDefaultCookie } from "@/lib/user-settings";

/** Keeps the server-readable settings mirror in step with localStorage after mount. */
export function SettingsCookieSync() {
  useEffect(() => {
    backfillArcadiaMultiagentDefaultCookie();
  }, []);

  return null;
}
