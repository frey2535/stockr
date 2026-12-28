import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EXPECTED_STOCKR_SUPABASE_HOST,
  NECALCUL8R_SUPABASE_HOST,
  classifyFetchFailure,
  classifyPostgrestTable,
  diagnoseStockrSupabase,
  supabaseProjectHost,
} from "./supabase-health.ts";

describe("supabase health classification", () => {
  it("parses the Stockr project host and rejects the NECalcul8r project", () => {
    assert.equal(
      supabaseProjectHost("https://mbejkcomahbckicwpght.supabase.co"),
      EXPECTED_STOCKR_SUPABASE_HOST,
    );
    assert.equal(
      supabaseProjectHost("https://gqdxvctvufalunaaopyj.supabase.co"),
      NECALCUL8R_SUPABASE_HOST,
    );
    const wrong = diagnoseStockrSupabase({
      configured: true,
      host: NECALCUL8R_SUPABASE_HOST,
      gotrue: null,
      stockrUsers: null,
      profiles: null,
      stockrSessions: null,
    });
    assert.equal(wrong.diagnosis, "wrong_project_necalcul8r");
  });

  it("treats a missing stockr_users schema-cache error as schema_missing", () => {
    assert.equal(
      classifyPostgrestTable({
        message: "Could not find the table 'public.stockr_users' in the schema cache",
        code: "PGRST205",
      }),
      "missing",
    );
    const result = diagnoseStockrSupabase({
      configured: true,
      host: EXPECTED_STOCKR_SUPABASE_HOST,
      gotrue: { ok: true, status: 200, ms: 40 },
      stockrUsers: {
        table: "stockr_users",
        present: false,
        ok: false,
        status: 404,
        ms: 50,
        error: "schema cache",
        code: "missing",
      },
      profiles: {
        table: "profiles",
        present: false,
        ok: false,
        status: 404,
        ms: 50,
        code: "missing",
      },
      stockrSessions: {
        table: "stockr_sessions",
        present: false,
        ok: false,
        status: 404,
        ms: 50,
        code: "missing",
      },
    });
    assert.equal(result.diagnosis, "schema_missing");
    assert.match(result.summary, /schema\.sql/);
  });

  it("detects a NECalcul8r-style profiles table on the wrong schema", () => {
    const result = diagnoseStockrSupabase({
      configured: true,
      host: EXPECTED_STOCKR_SUPABASE_HOST,
      gotrue: { ok: true, status: 200, ms: 40 },
      stockrUsers: {
        table: "stockr_users",
        present: false,
        ok: false,
        status: 404,
        ms: 50,
        code: "missing",
      },
      profiles: {
        table: "profiles",
        present: true,
        ok: true,
        status: 200,
        ms: 50,
      },
      stockrSessions: {
        table: "stockr_sessions",
        present: false,
        ok: false,
        status: 404,
        ms: 50,
        code: "missing",
      },
    });
    assert.equal(result.diagnosis, "wrong_project_profiles");
    assert.match(result.summary, /profiles/);
  });

  it("classifies aborted fetches as timeouts rather than missing tables", () => {
    const abort = new Error("The operation was aborted.");
    abort.name = "AbortError";
    assert.equal(classifyFetchFailure(abort).kind, "timeout");
    const result = diagnoseStockrSupabase({
      configured: true,
      host: EXPECTED_STOCKR_SUPABASE_HOST,
      gotrue: { ok: false, status: null, ms: 8000, error: "timed out" },
      stockrUsers: {
        table: "stockr_users",
        present: null,
        ok: false,
        status: null,
        ms: 8000,
        error: "timed out",
      },
      profiles: {
        table: "profiles",
        present: null,
        ok: false,
        status: null,
        ms: 8000,
        error: "timed out",
      },
      stockrSessions: {
        table: "stockr_sessions",
        present: null,
        ok: false,
        status: null,
        ms: 8000,
        error: "timed out",
      },
    });
    assert.equal(result.diagnosis, "timeout");
  });
});
