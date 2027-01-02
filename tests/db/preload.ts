/** For `bun test` in tests/db. The two server processes use the `react-server` condition instead. */
import { mock } from "bun:test";

import "./local-postgrest";

mock.module("server-only", () => ({}));
