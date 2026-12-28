import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_FETCH_TIMEOUT_MS, fetchWithTimeout } from "./supabase-health.ts";

const globalForSupabase = globalThis as unknown as { stockrSupabase?: SupabaseClient };

export function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  }
  if (!globalForSupabase.stockrSupabase) {
    globalForSupabase.stockrSupabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => fetchWithTimeout(input, init, SUPABASE_FETCH_TIMEOUT_MS),
      },
    });
  }
  return globalForSupabase.stockrSupabase;
}
