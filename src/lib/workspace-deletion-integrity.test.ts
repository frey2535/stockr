import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("Supabase workspace deletion is a single checked RPC, not partial client-side deletes", () => {
  const adapter = read("./db-supabase.ts");
  const start = adapter.indexOf("export async function deleteCompanyWorkspace");
  const end = adapter.indexOf("\nexport async function seedDemoTenant", start);
  const implementation = adapter.slice(start, end);
  assert.match(implementation, /rpc\("stockr_delete_company_workspace"/);
  assert.match(implementation, /throwIfError\(error, "Delete company workspace"\)/);
  assert.equal(implementation.includes(".from("), false);
  assert.equal(implementation.includes("for (const table"), false);
});

test("atomic deletion migration is owner-gated, tenant-scoped, and preserves shared user accounts", () => {
  const migration = read("../../supabase/migrations/20261209_atomic_company_deletion.sql");
  assert.match(migration, /role = 'owner'/);
  assert.match(migration, /where company_id = p_company_id/);
  assert.match(migration, /stockr_supplier_offers/);
  assert.match(migration, /stockr_catalog_imports/);
  assert.match(migration, /stockr_price_observations/);
  assert.match(migration, /stockr_rfq_jobs/);
  assert.match(migration, /stockr_operation_keys/);
  assert.match(migration, /affected_user_ids text\[\]/);
  assert.match(migration, /user_id = any\(affected_user_ids\)/);
  assert.match(migration, /delete from stockr_password_resets/);
  assert.match(migration, /delete from stockr_users/);
  assert.match(migration, /not exists \(select 1 from stockr_memberships m where m.user_id = u.id\)/);
  assert.match(migration, /grant execute on function stockr_delete_company_workspace\(text, text\) to service_role/);
  assert.equal(migration.includes("grant execute on function stockr_delete_company_workspace(text, text) to anon"), false);
});

test("account deletion cancels subscriptions before deleting workspace data", () => {
  const route = read("../app/api/account/delete/route.ts");
  assert.ok(route.indexOf("cancelPlaySubscription(") < route.indexOf("deleteCompanyWorkspace("));
  assert.ok(route.indexOf("stripe.subscriptions.cancel(") < route.indexOf("deleteCompanyWorkspace("));
});
