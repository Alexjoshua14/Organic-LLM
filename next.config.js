/** @type {import('next').NextConfig} */

const { createHash } = require("node:crypto");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");

const profileOverridesPath = existsSync(path.join(__dirname, ".local-profile-overrides.ts"))
  ? "./.local-profile-overrides.ts"
  : "./config/empty-profile-overrides.ts";

/** @type {import('./next.config.local.cjs') | null} */
let localConfig = null;
try {
  // Per-machine dev settings (LAN IP, etc.) — see next.config.local.cjs.example
  localConfig = require("./next.config.local.cjs");
} catch {
  localConfig = null;
}

const { version: appVersion } = require("./package.json");

// Only the fingerprint belongs in browser code. Both API routes read the server file.
const snapshot = path.join(__dirname, ".release-notes.json");
const releaseId = existsSync(snapshot)
  ? createHash("sha256").update(readFileSync(snapshot)).digest("hex")
  : "";

const nextConfig = {
  outputFileTracingIncludes: {
    "/api/release-notes": ["./.release-notes.json"],
    "/api/admin/release": ["./.release-notes.json"],
  },
  // Server Function arguments may contain user/session identifiers or private content.
  logging: {
    serverFunctions: false,
    // The loopback OAuth callback carries a one-time authorization code in its query.
    incomingRequests: { ignore: [/\/api\/subscription-chat\/callback/] },
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_RELEASE_ID: releaseId,
  },
  allowedDevOrigins: ["aetherion.local", "192.168.4.31", ...(localConfig?.allowedDevOrigins ?? [])],
  transpilePackages: ["@organic-llm/morph-physics"],
  turbopack: {
    resolveAlias: {
      "@/.local-profile-overrides": profileOverridesPath,
    },
  },
  webpack(config) {
    config.resolve.alias["@/.local-profile-overrides"] = path.resolve(
      __dirname,
      profileOverridesPath
    );

    return config;
  },
  experimental: {
    agentUpgrade: "security",
    optimizePackageImports: ["lucide-react", "framer-motion", "@radix-ui/react-icons"],
  },
};

module.exports = nextConfig;
