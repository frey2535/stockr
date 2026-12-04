import assert from "node:assert/strict";
import test from "node:test";
import {
  emailDeliveryConfigured,
  paidBillingConfigured,
  playBillingConfigured,
  playRtdnConfigured,
  productionBlockers,
  stripeBillingConfigured,
} from "./production-ready.ts";

const environmentKeys = [
  "NODE_ENV",
  "OPEN_NEXT_CLOUDFLARE",
  "CF_PAGES",
  "VERCEL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PRICE_PRO",
  "STRIPE_PRICE_FLEET",
  "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON",
  "STOCKR_PLAY_RTDN_AUDIENCE",
  "STOCKR_PLAY_RTDN_SERVICE_ACCOUNT",
  "RESEND_API_KEY",
  "RESEND_FROM",
  "STOCKR_ENABLE_DEMO",
  "NEXT_PUBLIC_STOCKR_DEMO",
] as const;

function withProductionEnvironment(run: () => void, values: Record<string, string> = {}) {
  const previous = new Map(environmentKeys.map((key) => [key, process.env[key]]));
  for (const key of environmentKeys) delete process.env[key];
  process.env.NODE_ENV = "production";
  Object.assign(process.env, values);
  try {
    run();
  } finally {
    for (const key of environmentKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("hosted production blocks missing database, billing, email, and demo safety", () => {
  withProductionEnvironment(() => {
    const blockers = productionBlockers();
    assert.ok(blockers.some((row) => /Supabase/i.test(row)));
    assert.ok(blockers.some((row) => /Stripe/i.test(row)));
    assert.ok(blockers.some((row) => /Google Play/i.test(row)));
    assert.ok(blockers.some((row) => /real-time developer notifications/i.test(row)));
    assert.ok(blockers.some((row) => /email/i.test(row)));
    assert.equal(paidBillingConfigured(), false);
  }, {
    STOCKR_ENABLE_DEMO: "1",
  });
});

test("billing and email configuration require all production credentials", () => {
  withProductionEnvironment(() => {
    assert.equal(stripeBillingConfigured(), true);
    assert.equal(playBillingConfigured(), true);
    assert.equal(playRtdnConfigured(), true);
    assert.equal(emailDeliveryConfigured(), true);
    assert.equal(paidBillingConfigured(), true);
    assert.deepEqual(productionBlockers(), []);
  }, {
    NEXT_PUBLIC_SUPABASE_URL: "https://stockr-test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role",
    STRIPE_SECRET_KEY: "sk_live_placeholder",
    STRIPE_WEBHOOK_SECRET: "whsec_placeholder",
    STRIPE_PRICE_PRO: "price_pro",
    STRIPE_PRICE_FLEET: "price_fleet",
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: "stockr@example.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\\ntest-key\\n-----END PRIVATE KEY-----",
    }),
    STOCKR_PLAY_RTDN_AUDIENCE: "https://stockr.example.com/api/billing/play/rtdn",
    STOCKR_PLAY_RTDN_SERVICE_ACCOUNT: "pubsub-push@example.iam.gserviceaccount.com",
    RESEND_API_KEY: "re_test_placeholder",
    RESEND_FROM: "Stockr <stockr@example.com>",
  });
});

test("invalid Google Play service-account JSON is rejected", () => {
  withProductionEnvironment(() => {
    assert.equal(playBillingConfigured(), false);
  }, {
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: "{not-json",
  });
});


test("production refuses Stripe test-mode keys", () => {
  withProductionEnvironment(() => {
    assert.equal(stripeBillingConfigured(), false);
    assert.ok(productionBlockers().some((row) => /non-live credentials/i.test(row)));
  }, {
    STRIPE_SECRET_KEY: "sk_test_placeholder",
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    STRIPE_PRICE_PRO: "price_pro",
    STRIPE_PRICE_FLEET: "price_fleet",
  });
});
