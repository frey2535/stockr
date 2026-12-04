import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const server = readFileSync(
  new URL("../app/api/billing/play/route.ts", import.meta.url),
  "utf8",
);
const nativePlugin = readFileSync(
  new URL("../../android/app/src/main/java/org/currentflowconsulting/stockr/PlayBillingPlugin.java", import.meta.url),
  "utf8",
);
const ownershipMigration = readFileSync(
  new URL("../../supabase/migrations/20261204_play_purchase_ownership.sql", import.meta.url),
  "utf8",
);

test("Google Play entitlements require a paid, unexpired subscription", () => {
  assert.match(server, /purchases\/subscriptions\//);
  assert.match(server, /expiryMillis <= Date\.now\(\)/);
  assert.match(server, /paymentState === 1 \|\| body\.paymentState === 2/);
  assert.doesNotMatch(server, /purchases\/products\//);
});

test("Android purchase flow does not fall back to one-time in-app products", () => {
  assert.match(nativePlugin, /ProductType\.SUBS/);
  assert.doesNotMatch(nativePlugin, /ProductType\.INAPP/);
});

test("Google Play purchase tokens can belong to only one company", () => {
  assert.match(ownershipMigration, /create unique index if not exists stockr_play_purchase_token_unique_idx/);
  assert.match(ownershipMigration, /having count\(\*\) > 1/);
});
