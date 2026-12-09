import { createPublicKey, verify as verifySignature } from "node:crypto";

type GoogleJwk = { kid: string; kty: string; n: string; e: string; alg?: string; use?: string };
type GoogleJwks = { keys: GoogleJwk[] };
type GooglePushClaims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  email?: string;
  email_verified?: boolean;
};

let cachedKeys: { byId: Map<string, GoogleJwk>; expiresAt: number } | null = null;

async function googleSigningKey(kid: string) {
  if (!cachedKeys || cachedKeys.expiresAt <= Date.now()) {
    const response = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!response.ok) throw new Error(`Could not load Google signing keys (HTTP ${response.status}).`);
    const jwks = (await response.json()) as GoogleJwks;
    const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 300);
    cachedKeys = {
      byId: new Map((jwks.keys || []).map((key) => [key.kid, key])),
      expiresAt: Date.now() + Math.max(60, Math.min(maxAge, 3600)) * 1000,
    };
  }
  return cachedKeys.byId.get(kid) || null;
}

/** Verify the OIDC bearer token configured on the Pub/Sub push subscription. */
export async function verifyGooglePubSubPush(request: Request) {
  const audience = process.env.STOCKR_PLAY_RTDN_AUDIENCE?.trim();
  const expectedEmail = process.env.STOCKR_PLAY_RTDN_SERVICE_ACCOUNT?.trim().toLowerCase();
  if (!audience || !expectedEmail) return false;

  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return false;

  const parts = match[1].split(".");
  if (parts.length !== 3) return false;

  let header: { alg?: string; kid?: string };
  let claims: GooglePushClaims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return false;
  }
  if (header.alg !== "RS256" || !header.kid) return false;

  const key = await googleSigningKey(header.kid);
  if (!key || key.kty !== "RSA" || !key.n || !key.e) return false;

  const valid = verifySignature(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: "jwk" } as Parameters<typeof createPublicKey>[0]),
    Buffer.from(parts[2], "base64url"),
  );
  if (!valid) return false;

  const issuerValid = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  const audienceValid = Array.isArray(claims.aud)
    ? claims.aud.includes(audience)
    : claims.aud === audience;
  const expiryValid = typeof claims.exp === "number" && claims.exp * 1000 > Date.now();
  const emailValid =
    claims.email?.toLowerCase() === expectedEmail && claims.email_verified === true;

  return issuerValid && audienceValid && expiryValid && emailValid;
}
