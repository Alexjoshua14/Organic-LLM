import { readGatewayProvider } from "@/lib/usage/gateway-attribution";

type Routing = { originalModelId?: unknown; modelAttempts?: unknown };

/**
 * Verify a Gateway routing report, not the underlying provider contract.
 * This never grants permission to send personal data. Evaluations contain
 * built-in fiction only, and the personal review engine has no network path.
 */
export function hasVerifiedGatewayRoute(
  metadata: unknown,
  expectedProvider: string,
  expectedModel?: string
): boolean {
  const gateway = (
    metadata as { gateway?: { enabledZeroDataRetention?: unknown; routing?: Routing } } | null
  )?.gateway;

  if (
    !expectedProvider ||
    gateway?.enabledZeroDataRetention !== true ||
    readGatewayProvider(metadata) !== expectedProvider
  )
    return false;

  const { originalModelId, modelAttempts } = gateway.routing ?? {};

  if (expectedModel && originalModelId !== undefined && originalModelId !== expectedModel)
    return false;
  // The detailed attempt trace is optional. When supplied, a successful final
  // route must not hide an earlier dispatch outside the permitted provider.
  if (modelAttempts === undefined) return true;

  return (
    Array.isArray(modelAttempts) &&
    modelAttempts.length > 0 &&
    modelAttempts.every((model) => {
      const attempts: unknown = model?.providerAttempts;

      return (
        Array.isArray(attempts) &&
        attempts.length > 0 &&
        attempts.every(
          (attempt) =>
            attempt?.provider === expectedProvider &&
            (attempt.credentialType === undefined || attempt.credentialType === "system")
        )
      );
    })
  );
}
