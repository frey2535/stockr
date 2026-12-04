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
    return Boolean(credentials.client_email?.trim() && credentials.private_key?.trim());
  } catch {
    return false;
  }
}

export function stripeBillingConfigured() {
  return Boolean(
    process.env.STRIPE_SECRET_KEY?.trim() &&
      process.env.STRIPE_WEBHOOK_SECRET?.trim() &&
      process.env.STRIPE_PRICE_PRO?.trim() &&
      process.env.STRIPE_PRICE_FLEET?.trim(),
  );
}

export function emailDeliveryConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM?.trim());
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
    blockers.push("Stripe web billing is incomplete. Configure the secret key, webhook secret, and both plan price IDs.");
  }
  if (hosted && !playBillingConfigured()) {
    blockers.push("Google Play billing is not configured with a valid service account.");
  }
  if (hosted && !emailDeliveryConfigured()) {
    blockers.push("Transactional email is not configured. Set RESEND_API_KEY and RESEND_FROM.");
  }
  if (
    hosted &&
    (process.env.STOCKR_ENABLE_DEMO === "1" || process.env.NEXT_PUBLIC_STOCKR_DEMO === "1")
  ) {
    blockers.push("Demo workspace access must be disabled in production.");
  }

  return blockers;
}
