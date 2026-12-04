import { createSign } from "node:crypto";
import { PLAY_PACKAGE } from "./play-products";
import { allowUnverifiedPlay } from "./production";

export type VerifiedPlaySubscription =
  | { ok: true; unverified: true; productId?: string; expiresAt?: null }
  | { ok: true; unverified: false; productId: string; expiresAt: string }
  | { ok: false; error: string };

function googleServiceJwt(credentials: { client_email: string; private_key: string; token_uri?: string }) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: credentials.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: credentials.token_uri || "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  ).toString("base64url");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(credentials.private_key.replace(/\\n/g, "\n"), "base64url")}`;
}

async function googleAccessToken() {
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  const credentials = JSON.parse(raw) as {
    client_email: string;
    private_key: string;
    token_uri?: string;
  };
  const response = await fetch(credentials.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: googleServiceJwt(credentials),
    }),
  });
  const data = (await response.json().catch(() => null)) as { access_token?: string } | null;
  if (!response.ok) throw new Error(`Google OAuth token request failed with HTTP ${response.status}.`);
  if (!data?.access_token) throw new Error("Google OAuth did not return an access token.");
  return data.access_token;
}

/** Verify only a Stockr subscription. One-time products must never grant a recurring plan. */
export async function verifyPlaySubscription(
  purchaseToken: string,
  expectedProductId?: string,
): Promise<VerifiedPlaySubscription> {
  const accessToken = await googleAccessToken();
  if (!accessToken) {
    if (allowUnverifiedPlay()) return { ok: true, unverified: true };
    return { ok: false, error: "Google Play billing is not configured on the server." };
  }

  const encoded = encodeURIComponent(purchaseToken);
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE}/purchases/subscriptionsv2/tokens/${encoded}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = (await response.json().catch(() => null)) as {
    subscriptionState?: string;
    lineItems?: Array<{ productId?: string; expiryTime?: string }>;
  } | null;

  if (response.status === 429 || response.status >= 500 || response.status === 401 || response.status === 403) {
    throw new Error(`Google Play subscription verification temporarily failed with HTTP ${response.status}.`);
  }
  if (!response.ok || !body) {
    return { ok: false, error: "Google Play did not recognize an active Stockr subscription." };
  }

  const item = expectedProductId
    ? body.lineItems?.find((line) => line.productId === expectedProductId)
    : body.lineItems?.find((line) => Boolean(line.productId));
  const productId = String(item?.productId || "");
  const expiryMillis = item?.expiryTime ? new Date(item.expiryTime).getTime() : 0;
  const stateAllowsAccess = [
    "SUBSCRIPTION_STATE_ACTIVE",
    "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
    "SUBSCRIPTION_STATE_CANCELED",
  ].includes(String(body.subscriptionState || ""));
  if (!stateAllowsAccess || !Number.isFinite(expiryMillis) || expiryMillis <= Date.now()) {
    return { ok: false, error: "Google Play subscription is pending, on hold, expired, or not paid." };
  }

  return {
    ok: true,
    unverified: false,
    productId,
    expiresAt: new Date(expiryMillis).toISOString(),
  };
}


/** Stop future renewal before a company workspace is permanently deleted. */
export async function cancelPlaySubscription(productId: string, purchaseToken: string) {
  const accessToken = await googleAccessToken();
  if (!accessToken) throw new Error("Google Play server credentials are unavailable; the subscription was not cancelled.");
  const encoded = encodeURIComponent(purchaseToken);
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE}/purchases/subscriptionsv2/tokens/${encoded}:cancel`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    throw new Error(`Google Play could not cancel this subscription (HTTP ${response.status}).`);
  }
}
