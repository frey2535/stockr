import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const checkout = readFileSync(new URL("../app/api/billing/checkout/route.ts", import.meta.url), "utf8");
const portal = readFileSync(new URL("../app/api/billing/portal/route.ts", import.meta.url), "utf8");
const confirm = readFileSync(new URL("../app/api/billing/confirm/route.ts", import.meta.url), "utf8");
const webhook = readFileSync(new URL("../app/api/billing/webhook/route.ts", import.meta.url), "utf8");
const deletion = readFileSync(new URL("../app/api/account/delete/route.ts", import.meta.url), "utf8");
const playRtdn = readFileSync(new URL("../app/api/billing/play/rtdn/route.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../supabase/migrations/20261204_stripe_subscription_ownership.sql", import.meta.url),
  "utf8",
);

test("a company cannot create a second Stripe subscription while one is linked", () => {
  assert.match(checkout, /billing\.stripeSubscriptionId/);
  assert.match(checkout, /stripe_portal/);
  assert.match(checkout, /playPurchaseActive/);
});

test("Stripe portal is scoped to the exact company customer", () => {
  assert.match(portal, /getCompanyBilling\(account\.company\.id\)/);
  assert.match(portal, /customer: billing\.stripeCustomerId/);
  assert.doesNotMatch(portal, /customers\.list\(\{ email:/);
});

test("out-of-order Stripe webhooks cannot replace a newer company subscription", () => {
  assert.match(webhook, /existing\.stripeSubscriptionId && existing\.stripeSubscriptionId !== subscription\.id/);
  assert.match(migration, /create unique index if not exists stockr_stripe_subscription_unique_idx/);
});

test("permanent workspace deletion cancels subscriptions before deleting data", () => {
  assert.match(deletion, /stripe\.subscriptions\.cancel/);
  assert.match(deletion, /cancelPlaySubscription/);
  assert.match(deletion, /if \(billing\.playPurchaseToken\)/);
  assert.match(deletion, /if \(!billing\.playExpiresAt\)/);
  assert.match(deletion, /subscription expiration is unknown/);
  const handler = deletion.slice(deletion.indexOf("export async function POST"));
  assert.ok(handler.indexOf("cancelPlaySubscription(") < handler.indexOf("deleteCompanyWorkspace("));
  assert.ok(handler.indexOf("subscription expiration is unknown") < handler.indexOf("deleteCompanyWorkspace("));
});


test("checkout confirmation requires the same company and persists the subscription ID", () => {
  assert.match(confirm, /session\.metadata\?\.companyId !== account\.company\.id/);
  assert.match(confirm, /subscription\.metadata\?\.companyId !== account\.company\.id/);
  assert.match(confirm, /setStripeSubscription\(account\.company\.id/);
});


test("Play RTDN requires authenticated Pub/Sub and re-verifies subscription state", () => {
  assert.match(playRtdn, /verifyGooglePubSubPush\(request\)/);
  assert.match(playRtdn, /PLAY_PACKAGE/);
  assert.match(playRtdn, /verifyPlaySubscription\(/);
  assert.match(playRtdn, /clearPlayPurchase\(/);
});
