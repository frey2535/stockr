import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { getCompanyState } from "@/lib/db";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isSupabaseConfigured } from "@/lib/db-config";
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
    const workspace = await getCompanyState(companyId);
    const supplemental = {
      storageZones: [] as Record<string, unknown>[],
      storageBins: [] as Record<string, unknown>[],
      reservations: [] as Record<string, unknown>[],
      materialRequests: [] as Record<string, unknown>[],
      materialRequestLines: [] as Record<string, unknown>[],
      cycleCountSessions: [] as Record<string, unknown>[],
      cycleCountLines: [] as Record<string, unknown>[],
      suppliers: [] as Record<string, unknown>[],
      supplierOffers: [] as Record<string, unknown>[],
      sourcingRules: [] as Record<string, unknown>[],
      priceObservations: [] as Record<string, unknown>[],
      rfqJobs: [] as Record<string, unknown>[],
      catalogImports: [] as Record<string, unknown>[],
    };

    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin();
      const [
        storageZones,
        storageBins,
        reservations,
        materialRequests,
        materialRequestLines,
        cycleCountSessions,
        cycleCountLines,
        suppliers: supplemental.suppliers,
        supplierOffers,
        sourcingRules,
        priceObservations,
        rfqJobs,
        catalogImports,
      ] = await Promise.all([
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
      Object.assign(supplemental, {
        storageZones, storageBins, reservations, materialRequests, materialRequestLines,
        cycleCountSessions, cycleCountLines, suppliers, supplierOffers, sourcingRules,
        priceObservations, rfqJobs, catalogImports,
      });
    }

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
        storage_zones: supplemental.storageZones,
        storage_bins: supplemental.storageBins,
        inventory_reservations: supplemental.reservations,
        material_requests: supplemental.materialRequests,
        material_request_lines: supplemental.materialRequestLines,
        cycle_count_sessions: supplemental.cycleCountSessions,
        cycle_count_lines: supplemental.cycleCountLines,
      },
      supplier_intelligence: {
        suppliers,
        offers: supplemental.supplierOffers,
        sourcing_rules: supplemental.sourcingRules,
        price_observations: supplemental.priceObservations,
        rfq_jobs: supplemental.rfqJobs,
      },
      catalog_imports: supplemental.catalogImports,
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
