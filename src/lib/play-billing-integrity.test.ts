import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const server = readFileSync(new URL("./play-server.ts", import.meta.url), "utf8");
const database = readFileSync(new URL("./db-supabase.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/billing/play/route.ts", import.meta.url), "utf8");
const nativePlugin = readFileSync(
  new URL("../../android/app/src/main/java/org/currentflowconsulting/stockr/PlayBillingPlugin.java", import.meta.url),
  "utf8",
);
const billingPage = readFileSync(new URL("../app/(app)/billing/page.tsx", import.meta.url), "utf8");
const ownershipMigration = readFileSync(
  new URL("../../supabase/migrations/20261204_play_purchase_ownership.sql", import.meta.url),
  "utf8",
);

test("Google Play entitlements require a paid, unexpired subscription", () => {
  assert.match(server, /purchases\/subscriptionsv2\/tokens/);
  assert.match(server, /expiryMillis <= Date\.now\(\)/);
  assert.match(server, /SUBSCRIPTION_STATE_IN_GRACE_PERIOD/);
  assert.doesNotMatch(server, /purchases\/subscriptions\/[^v]/);
  assert.doesNotMatch(server, /purchases\/products\//);
  assert.match(route, /verifyPlaySubscription/);
});

test("Android purchase flow does not fall back to one-time in-app products", () => {
  assert.match(nativePlugin, /ProductType\.SUBS/);
  assert.doesNotMatch(nativePlugin, /ProductType\.INAPP/);
});

test("Google Play purchase acknowledgement follows successful server verification", () => {
  const updateHandler = nativePlugin.match(
    /public void onPurchasesUpdated[\s\S]*?private JSObject purchaseObject/,
  )?.[0] || "";
  assert.ok(updateHandler);
  assert.doesNotMatch(updateHandler, /acknowledgePurchase/);
  assert.match(nativePlugin, /public void acknowledge\(PluginCall call\)/);
  assert.match(billingPage, /if \(!response\.ok\)[\s\S]*?acknowledgePlayPurchase\(purchaseToken\)/);
});

test("Google Play purchase tokens can belong to only one company", () => {
  assert.match(ownershipMigration, /create unique index if not exists stockr_play_purchase_token_unique_idx/);
  assert.match(ownershipMigration, /having count\(\*\) > 1/);
  assert.match(server, /purchases\/subscriptionsv2\/tokens\/\$\{encoded\}:cancel/);
});


test("expired Google Play plans are reconciled against renewals with a bounded outage grace period", () => {
  assert.match(database, /verifyPlaySubscription\(/);
  assert.match(database, /72 \* 60 \* 60 \* 1000/);
  assert.match(database, /downgradeExpiredPlayPlan/);
});
