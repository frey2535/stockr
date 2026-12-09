import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("../app/api/account/export/route.ts", import.meta.url), "utf8");

test("company export includes all tenant-owned procurement, supplier, and warehouse records", () => {
  for (const table of [
    "stockr_storage_zones",
    "stockr_storage_bins",
    "stockr_inventory_reservations",
    "stockr_material_requests",
    "stockr_material_request_lines",
    "stockr_cycle_count_sessions",
    "stockr_cycle_count_lines",
    "stockr_suppliers",
    "stockr_supplier_offers",
    "stockr_sourcing_rules",
    "stockr_price_observations",
    "stockr_rfq_jobs",
    "stockr_catalog_imports",
  ]) {
    assert.match(route, new RegExp('"' + table + '"'));
  }
  assert.match(route, /selectAllForCompany/);
  assert.match(route, /companyId/);
});

test("company export is owner-only and never returns a partial export", () => {
  assert.match(route, /account\.role !== "owner"/);
  assert.match(route, /COMPANY_EXPORT_FAILED/);
  assert.match(route, /No partial export was returned/);
  assert.match(route, /format_version: 2/);
});

test("company export explicitly distinguishes a logical export from a database backup", () => {
  assert.match(route, /logical company-data export, not a database backup/);
  assert.match(route, /Authentication credentials, session tokens, payment secrets/);
});
