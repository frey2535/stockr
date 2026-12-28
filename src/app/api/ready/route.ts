import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/db-config";
import {
  emailDeliveryConfigured,
  playBillingConfigured,
  playRtdnConfigured,
  productionBlockers,
  stripeBillingConfigured,
} from "@/lib/production-ready";
import { probeStockrSupabase } from "@/lib/supabase-health";

export const runtime = "nodejs";

type DatabaseHealth = {
  ok?: boolean;
  missing_tables?: string[];
  missing_functions?: string[];
  missing_rls_tables?: string[];
  insecure_functions?: string[];
  unsafe_policies?: string[];
  missing_indexes?: string[];
  missing_columns?: string[];
};

export async function GET() {
  const blockers = productionBlockers();
  let database: DatabaseHealth | null = null;
  let supabase: Awaited<ReturnType<typeof probeStockrSupabase>> | { diagnosis: string; summary: string } | null =
    null;

  if (!isSupabaseConfigured()) {
    blockers.push("Supabase is not configured.");
    supabase = {
      diagnosis: "not_configured",
      summary: "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not both set.",
    };
  } else {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY as string;
    try {
      supabase = await probeStockrSupabase(url, key);
      if (supabase.diagnosis !== "ok") {
        blockers.push(supabase.summary);
      }
      if (supabase.diagnosis === "ok") {
        const { getSupabaseAdmin } = await import("@/lib/supabase-admin");
        const { data, error } = await getSupabaseAdmin().rpc("stockr_production_health");
        if (error) {
          const detail = String(error.code || error.message || "unknown").slice(0, 180);
          blockers.push(
            `The production database health probe is missing or unavailable (${detail}). Apply supabase/migrations/20261204_production_health_gate.sql.`,
          );
        } else {
          database = data as DatabaseHealth;
          if (!database?.ok) {
            const missingTables = database?.missing_tables || [];
            const missingFunctions = database?.missing_functions || [];
            const missingRlsTables = database?.missing_rls_tables || [];
            const insecureFunctions = database?.insecure_functions || [];
            const unsafePolicies = database?.unsafe_policies || [];
            const missingIndexes = database?.missing_indexes || [];
            const missingColumns = database?.missing_columns || [];
            blockers.push(
              `Database schema/security is incomplete. Missing tables: ${missingTables.join(", ") || "none reported"}. Missing functions: ${missingFunctions.join(", ") || "none reported"}. Tables without row-level security: ${missingRlsTables.join(", ") || "none reported"}. RPCs without secure grants: ${insecureFunctions.join(", ") || "none reported"}. Unsafe public/anonymous policies: ${unsafePolicies.join(", ") || "none reported"}. Missing integrity indexes: ${missingIndexes.join(", ") || "none reported"}. Missing columns: ${missingColumns.join(", ") || "none reported"}.`,
            );
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      blockers.push(`Could not reach the Stockr production database (${message.slice(0, 160)}).`);
    }
  }

  const ok = blockers.length === 0 && database?.ok === true;
  return NextResponse.json(
    {
      ok,
      stripe: stripeBillingConfigured(),
      play: playBillingConfigured(),
      playRtdn: playRtdnConfigured(),
      email: emailDeliveryConfigured(),
      supabase,
      database,
      blockers,
    },
    { status: ok ? 200 : 503 },
  );
}
