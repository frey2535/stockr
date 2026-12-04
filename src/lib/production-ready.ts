function hostedProduction() {
  return Boolean(
    process.env.OPEN_NEXT_CLOUDFLARE ||
      process.env.CF_PAGES ||
      process.env.VERCEL ||
      process.env.NODE_ENV === "production",
  );
}

export function playBillingConfigured() {
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return false;
  try {
    const credentials = JSON.parse(raw) as { client_email?: string; private_key?: string };
    return Boolean(
      credentials.client_email?.trim() &&
        credentials.client_email.includes("@") &&
        credentials.private_key?.includes("-----BEGIN PRIVATE KEY-----") &&
        credentials.private_key.includes("-----END PRIVATE KEY-----"),
    );
  } catch {
    return false;
  }
}

export function stripeBillingConfigured() {
  const secret = process.env.STRIPE_SECRET_KEY?.trim() || "";
  const webhook = process.env.STRIPE_WEBHOOK_SECRET?.trim() || "";
  const pro = process.env.STRIPE_PRICE_PRO?.trim() || "";
  const fleet = process.env.STRIPE_PRICE_FLEET?.trim() || "";
  return Boolean(
    secret.startsWith("sk_live_") &&
      webhook.startsWith("whsec_") &&
      pro.startsWith("price_") &&
      fleet.startsWith("price_"),
  );
}

export function emailDeliveryConfigured() {
  return Boolean(
    process.env.RESEND_API_KEY?.trim().startsWith("re_") &&
      process.env.RESEND_FROM?.trim().includes("@"),
  );
}

export function playRtdnConfigured() {
  return Boolean(
    process.env.STOCKR_PLAY_RTDN_AUDIENCE?.trim() &&
      process.env.STOCKR_PLAY_RTDN_SERVICE_ACCOUNT?.trim().includes("@"),
  );
}

export function paidBillingConfigured() {
  return stripeBillingConfigured() && playBillingConfigured();
}

export function productionBlockers() {
  const blockers: string[] = [];
  const hosted = hostedProduction();
  const supabaseReady = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,
  );

  if (hosted && !supabaseReady) {
    blockers.push("Supabase is not configured.");
  }
  if (hosted && !stripeBillingConfigured()) {
    blockers.push("Stripe web billing is incomplete or is using non-live credentials. Configure the live secret key, webhook secret, and both live plan price IDs.");
  }
  if (hosted && !playBillingConfigured()) {
    blockers.push("Google Play billing is not configured with a valid service-account private key.");
  }
  if (hosted && !playRtdnConfigured()) {
    blockers.push("Google Play real-time developer notifications are not configured with an authenticated Pub/Sub push audience and service account.");
  }
  if (hosted && !emailDeliveryConfigured()) {
    blockers.push("Transactional email is not configured. Set a Resend API key and verified sender address.");
  }
  if (
    hosted &&
    (process.env.STOCKR_ENABLE_DEMO === "1" || process.env.NEXT_PUBLIC_STOCKR_DEMO === "1")
  ) {
    blockers.push("Demo workspace access must be disabled in production.");
  }

  return blockers;
}
