import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { getCompanyState } from "@/lib/db";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { selectAllForCompany } from "@/lib/supabase-page";

export const runtime = "nodejs";

export async function GET() {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (account.role !== "owner") {
    return NextResponse.json({ error: "Only the company owner can export the workspace." }, { status: 403 });
  }

  try {
    const companyId = account.company.id;
    const supabase = getSupabaseAdmin();
    const [
      workspace,
      storageZones,
      storageBins,
      reservations,
      materialRequests,
      materialRequestLines,
      cycleCountSessions,
      cycleCountLines,
      suppliers,
      supplierOffers,
      sourcingRules,
      priceObservations,
      rfqJobs,
      catalogImports,
    ] = await Promise.all([
      getCompanyState(companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_storage_zones", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_storage_bins", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_inventory_reservations", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_material_requests", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_material_request_lines", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_cycle_count_sessions", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_cycle_count_lines", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_suppliers", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_supplier_offers", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_sourcing_rules", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_price_observations", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_rfq_jobs", companyId),
      selectAllForCompany<Record<string, unknown>>(supabase, "stockr_catalog_imports", companyId),
    ]);

    return NextResponse.json({
      format: "stockr-company-export",
      format_version: 2,
      exported_at: new Date().toISOString(),
      company: {
        id: companyId,
        name: account.company.name,
        plan: account.company.plan,
        plan_status: account.company.planStatus,
      },
      members: (account.members || []).map((member) => ({
        id: member.id,
        email: member.email,
        name: member.name,
        role: member.role,
      })),
      workspace,
      operations: {
        storage_zones: storageZones,
        storage_bins: storageBins,
        inventory_reservations: reservations,
        material_requests: materialRequests,
        material_request_lines: materialRequestLines,
        cycle_count_sessions: cycleCountSessions,
        cycle_count_lines: cycleCountLines,
      },
      supplier_intelligence: {
        suppliers,
        offers: supplierOffers,
        sourcing_rules: sourcingRules,
        price_observations: priceObservations,
        rfq_jobs: rfqJobs,
      },
      catalog_imports: catalogImports,
      export_notes: [
        "This is a logical company-data export, not a database backup.",
        "Authentication credentials, session tokens, payment secrets, and internal idempotency keys are intentionally excluded.",
        "Uploaded CSV source files are not retained by Stockr; catalog import metadata and resulting catalog records are included.",
      ],
    });
  } catch (error) {
    console.error("GET /api/account/export", error);
    return NextResponse.json(
      {
        error: "The company export could not be completed. No partial export was returned.",
        code: "COMPANY_EXPORT_FAILED",
      },
      { status: 503 },
    );
  }
}
