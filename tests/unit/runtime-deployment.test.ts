import { describe, expect, test } from "bun:test";

import {
  resolveRuntimeDeployment,
  resolveRuntimeShortSha,
} from "@/lib/runtime/deployment";

describe("resolveRuntimeDeployment", () => {
  test("allowlists ORGANIC_DEPLOYMENT", () => {
    expect(resolveRuntimeDeployment({ ORGANIC_DEPLOYMENT: "aetherion" })).toBe("aetherion");
    expect(resolveRuntimeDeployment({ ORGANIC_DEPLOYMENT: "local" })).toBe("local");
    expect(resolveRuntimeDeployment({ ORGANIC_DEPLOYMENT: "vercel-preview" })).toBe(
      "vercel-preview"
    );
    expect(resolveRuntimeDeployment({ ORGANIC_DEPLOYMENT: "vercel-production" })).toBe(
      "vercel-production"
    );
  });

  test("ignores malformed ORGANIC_DEPLOYMENT and does not echo it", () => {
    expect(
      resolveRuntimeDeployment({
        ORGANIC_DEPLOYMENT: "evil-host.internal",
        VERCEL_ENV: "preview",
      })
    ).toBe("vercel-preview");
    expect(
      resolveRuntimeDeployment({
        ORGANIC_DEPLOYMENT: "aetherion\nHost: x",
      })
    ).toBe("local");
  });

  test("maps Vercel env when Organic deployment is unset", () => {
    expect(resolveRuntimeDeployment({ VERCEL_ENV: "production" })).toBe("vercel-production");
    expect(resolveRuntimeDeployment({ VERCEL_ENV: "preview" })).toBe("vercel-preview");
    expect(resolveRuntimeDeployment({ VERCEL: "1" })).toBe("vercel-preview");
    expect(resolveRuntimeDeployment({})).toBe("local");
  });
});

describe("resolveRuntimeShortSha", () => {
  test("prefers ORGANIC_RELEASE_SHA and shortens to 7 hex", () => {
    expect(
      resolveRuntimeShortSha({
        ORGANIC_RELEASE_SHA: "89e5c90e0adc5cf99dbdf67da963c378f1cd9f25",
        VERCEL_GIT_COMMIT_SHA: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      })
    ).toBe("89e5c90");
  });

  test("falls back to VERCEL_GIT_COMMIT_SHA", () => {
    expect(
      resolveRuntimeShortSha({
        VERCEL_GIT_COMMIT_SHA: "deadbeefcafebabe0123456789abcdef01234567",
      })
    ).toBe("deadbee");
  });

  test("rejects malformed SHAs", () => {
    expect(resolveRuntimeShortSha({ ORGANIC_RELEASE_SHA: "not-a-sha" })).toBe("unknown");
    expect(resolveRuntimeShortSha({ ORGANIC_RELEASE_SHA: "xyz1234" })).toBe("unknown");
    expect(resolveRuntimeShortSha({ ORGANIC_RELEASE_SHA: "" })).toBe("unknown");
    expect(resolveRuntimeShortSha({})).toBe("unknown");
  });
});
