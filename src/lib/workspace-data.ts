import type { SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured } from "./db-config";
import { getCompanyState } from "./db";
import { getSupabaseAdmin } from "./supabase-admin";
import { selectAllForCompanySafe, selectAllMatching } from "./supabase-page";
import { identifyRemoteProduct } from "./barcode-lookup";
import { barcodeVariants } from "./barcode";
import { materialMatchesCode, materialMatchesQuery, onHand, totalValue } from "./inventory";
import { opsFromProjects } from "./ops-state";
import { visibleProjects } from "./persist-state";
import { listRestockNeeds } from "./replenish";
import { restockMaterialIds } from "./restock-scope";
import { WORKSPACE_PAGE_SIZE } from "./types";
import type {
  AccessCode,
  InventoryItem,
  Location,
  IdentifiedProduct,
  Material,
  Project,
  PurchaseOrder,
  Settings,
  StockRule,
  StoreState,
  Tool,
  Transaction,
  WorkspaceShell,
} from "./types";
import type { DashboardPayload } from "./workspace-types";
import { mergeToolLists, toolsFromProjects } from "./tools-state";
import { ensureDayOneCatalog } from "./dayone-catalog-bootstrap";
import { MATERIAL_BASE_COLUMNS } from "./material-write";

function clampLimit(value: number | undefined) {
  return Math.min(Math.max(value || WORKSPACE_PAGE_SIZE, 1), 100);
}

function sanitizeFilter(value: string) {
  return value.replace(/[%_,.()\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

function mapMaterial(row: Record<string, unknown>): Material {
  return {
    ...(row as Material),
    unit_cost: row.unit_cost == null ? null : Number(row.unit_cost),
    reorder_point: row.reorder_point == null ? null : Number(row.reorder_point),
    min_stock_level: row.min_stock_level == null ? null : Number(row.min_stock_level),
    mpn: String(row.mpn || ""),
    upc: String(row.upc || ""),
    supplier_number: String(row.supplier_number || ""),
    aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
  };
}

function stockRulesFromProjects(projects: Project[], fallback: StockRule[] = []) {
  return opsFromProjects(projects, { stockRules: fallback, catalogIds: [] }).stockRules;
}

function attachLocationRules(
  byLocation: { location: Location; quantity: number }[],
  materialId: string,
  rules: StockRule[],
) {
  return byLocation.map((row) => {
    const rule = rules.find((item) => item.material_id === materialId && item.location_id === row.location.id);
    return {
      ...row,
      min: rule?.min ?? null,
      max: rule?.max ?? null,
      belowMin: rule ? row.quantity < rule.min : false,
    };
  });
}

function mapInventory(row: Record<string, unknown>): InventoryItem {
  return {
    id: String(row.id),
    material_id: String(row.material_id),
    location_id: String(row.location_id),
    quantity: Number(row.quantity),
  };
}

function mapTransaction(row: Record<string, unknown>): Transaction {
  return {
    ...(row as Transaction),
    quantity: Number(row.quantity),
  };
}

function shellFromState(state: StoreState): WorkspaceShell {
  return {
    settings: state.settings,
    locations: state.locations,
    projects: state.projects,
    accessCodes: state.accessCodes,
    tools: state.tools || [],
    stockRules: state.stockRules || [],
    counts: {
      locations: state.locations.length,
      materials: state.materials.length,
      inventoryRows: state.inventory.length,
      transactions: state.transactions.length,
      purchaseOrders: state.purchaseOrders.length,
      tools: (state.tools || []).length,
    },
  };
}

export function emptyWorkspaceShell(companyName = "New company"): WorkspaceShell {
  return {
    settings: {
      company_name: companyName,
      logo_url: "",
      primary_color: "#2563eb",
      accent_color: "#f97316",
      buildr_linked: false,
      buildr_company_id: "",
      supplier_web_search: true,
      allow_broad_web_search: true,
    },
    locations: [],
    projects: [],
    accessCodes: [],
    tools: [],
    stockRules: [],
    counts: { locations: 0, materials: 0, inventoryRows: 0, transactions: 0, purchaseOrders: 0, tools: 0 },
  };
}

function countOrThrow(result: { count: number | null; error: { message: string } | null }, label: string) {
  if (result.error) throw new Error(`Count ${label}: ${result.error.message}`);
  return result.count || 0;
}

/**
 * Load the signed-in company's workspace shell.
 *
 * Database errors are deliberately propagated. Returning an empty shell on a
 * transient database failure can make a populated company look like it has
 * no inventory and can lead users to make unsafe operational decisions.
 */
export async function getWorkspaceShell(companyId: string): Promise<WorkspaceShell> {
  if (!isSupabaseConfigured()) {
    return shellFromState(await getCompanyState(companyId));
  }

  const supabase = getSupabaseAdmin();
  await ensureDayOneCatalog(companyId);
  const [companyRes, locations, projects, codes, tools, materials, inventory, transactions, purchaseOrders] =
    await Promise.all([
      supabase.from("stockr_companies").select("*").eq("id", companyId).maybeSingle(),
      selectAllForCompanySafe<Location>(supabase, "stockr_locations", companyId),
      selectAllForCompanySafe<Project>(supabase, "stockr_projects", companyId),
      selectAllForCompanySafe<AccessCode>(supabase, "stockr_access_codes", companyId),
      selectAllForCompanySafe<Tool>(supabase, "stockr_tools", companyId),
      supabase.from("stockr_materials").select("id", { count: "exact", head: true }).eq("company_id", companyId),
      supabase.from("stockr_inventory").select("id", { count: "exact", head: true }).eq("company_id", companyId),
      supabase.from("stockr_transactions").select("id", { count: "exact", head: true }).eq("company_id", companyId),
      supabase.from("stockr_purchase_orders").select("id", { count: "exact", head: true }).eq("company_id", companyId),
    ]);

  if (companyRes.error) throw new Error(`Load company: ${companyRes.error.message}`);
  const company = companyRes.data;
  if (!company) throw new Error("Company workspace was not found.");

  const settings: Settings = {
    company_name: company.name || "New company",
    logo_url: company.logo_url || "",
    primary_color: company.primary_color || "#2563eb",
    accent_color: company.accent_color || "#f97316",
    buildr_linked: Boolean(company.buildr_linked),
    buildr_company_id: company.buildr_company_id || "",
    supplier_web_search: company.supplier_web_search !== false,
    allow_broad_web_search: company.allow_broad_web_search !== false,
  };

  const resolvedTools = mergeToolLists(tools, toolsFromProjects(projects));
  const stockRules = stockRulesFromProjects(projects);

  return {
    settings,
    locations,
    projects: visibleProjects(projects),
    accessCodes: codes,
    tools: resolvedTools,
    stockRules,
    counts: {
      locations: locations.length,
      materials: countOrThrow(materials, "materials"),
      inventoryRows: countOrThrow(inventory, "inventory"),
      transactions: countOrThrow(transactions, "transactions"),
      purchaseOrders: countOrThrow(purchaseOrders, "purchase_orders"),
      tools: resolvedTools.length,
    },
  };
}
