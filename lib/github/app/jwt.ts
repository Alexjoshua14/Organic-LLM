import { createPrivateKey, sign } from "node:crypto";

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/**
 * An App JWT (RS256) for App-authenticated calls: minting installation tokens. `iat` is skewed
 * back a minute for clock drift; GitHub caps `exp` at ten minutes.
 */
export function createGithubAppJwt(appId: string, privateKeyPem: string, now = Date.now()): string {
  const seconds = Math.floor(now / 1000);
  const unsigned = `${base64urlJson({ alg: "RS256", typ: "JWT" })}.${base64urlJson({
    iat: seconds - 60,
    exp: seconds + 9 * 60,
    iss: appId,
  })}`;
  const signature = sign(
    "RSA-SHA256",
    new TextEncoder().encode(unsigned),
    createPrivateKey(privateKeyPem)
  );

  return `${unsigned}.${signature.toString("base64url")}`;
}
