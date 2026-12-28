import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261204_password_reset_security.sql", import.meta.url),
  "utf8",
);
const adapter = readFileSync(new URL("./db-supabase.ts", import.meta.url), "utf8");

test("password reset locks and consumes a valid token once", () => {
  assert.match(migration, /for update/i);
  assert.match(migration, /expires_at > clock_timestamp\(\)/i);
  assert.match(migration, /delete from stockr_password_resets/i);
});

test("password reset revokes all existing sessions atomically", () => {
  assert.match(migration, /delete from stockr_sessions[\s\S]*where user_id = reset_user_id/i);
  assert.match(migration, /security definer/i);
});

test("Supabase password reset requires the atomic database function", () => {
  assert.match(adapter, /stockr_consume_password_reset/);
  assert.match(adapter, /Password reset security migration is required/);
  assert.doesNotMatch(adapter, /bcrypt\.compareSync\(token/);
});
