/**
 * Runs before tests/preload.ts so JSDOM globals exist before mocks and any module
 * that may load @react-aria/interactions at init time.
 */
import { appReactPlugin } from "./helpers/app-react";
import { installTestJsdom } from "./helpers/install-test-jsdom";

Bun.plugin(appReactPlugin);
installTestJsdom();

import "fake-indexeddb/auto";
