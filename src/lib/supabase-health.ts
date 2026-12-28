export const SUPABASE_FETCH_TIMEOUT_MS = 8000;

export const EXPECTED_STOCKR_SUPABASE_HOST = "mbejkcomahbckicwpght.supabase.co";
export const NECALCUL8R_SUPABASE_HOST = "gqdxvctvufalunaaopyj.supabase.co";

export type ProbeOutcome = {
  ok: boolean;
  status: number | null;
  ms: number;
  error?: string;
  code?: string;
};

export type TableProbe = ProbeOutcome & {
  table: string;
  present: boolean | null;
};

export type StockrSupabaseDiagnosis =
  | "not_configured"
  | "wrong_project_necalcul8r"
  | "wrong_project_profiles"
  | "schema_missing"
  | "unreachable"
  | "timeout"
  | "gotrue_down"
  | "auth_key"
  | "ok"
  | "unknown";

export function supabaseProjectHost(url: string | undefined | null): string | null {
  if (!url?.trim()) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function classifyFetchFailure(error: unknown): { kind: "timeout" | "unreachable" | "other"; message: string } {
  const message = error instanceof Error ? error.message : String(error || "unknown");
  const name = error instanceof Error ? error.name : "";
  const lower = message.toLowerCase();
  if (name === "AbortError" || /aborted|timed out|timeout/i.test(message)) {
    return { kind: "timeout", message: "timed out" };
  }
  if (
    /fetch failed|failed to fetch|network|enotfound|econnrefused|econnreset|ssl|tls|eof|certificate|paused|not found/i.test(
      lower,
    )
  ) {
    return { kind: "unreachable", message: message.slice(0, 160) };
  }
  return { kind: "other", message: message.slice(0, 160) };
}

export function classifyPostgrestTable(error: { message?: string; code?: string } | null): "present" | "missing" | "forbidden" | "timeout" | "other" {
  if (!error) return "present";
  const message = String(error.message || "");
  const code = String(error.code || "");
  if (/abort|timed out|timeout/i.test(message)) return "timeout";
  if (
    code === "PGRST205" ||
    code === "42P01" ||
    /could not find the table|schema cache|does not exist|relation .* does not exist/i.test(message)
  ) {
    return "missing";
  }
  if (code === "42501" || /permission denied|row-level security|rls/i.test(message)) return "forbidden";
  return "other";
}

export function diagnoseStockrSupabase(input: {
  configured: boolean;
  host: string | null;
  gotrue: ProbeOutcome | null;
  stockrUsers: TableProbe | null;
  profiles: TableProbe | null;
  stockrSessions: TableProbe | null;
}): { diagnosis: StockrSupabaseDiagnosis; summary: string } {
  if (!input.configured || !input.host) {
    return {
      diagnosis: "not_configured",
      summary: "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not both set.",
    };
  }
  if (input.host === NECALCUL8R_SUPABASE_HOST) {
    return {
      diagnosis: "wrong_project_necalcul8r",
      summary: "This app is pointed at the NECalcul8r Supabase project. Point it at Stockr's project instead.",
    };
  }

  const gotrue = input.gotrue;
  const users = input.stockrUsers;
  const profiles = input.profiles;
  const sessions = input.stockrSessions;
  const anyTimeout = [gotrue, users, profiles, sessions].some((row) => row && /timed out/i.test(row.error || "") && !row.ok);
  if (anyTimeout && [users, sessions].every((row) => !row?.ok)) {
    return {
      diagnosis: "timeout",
      summary: "GoTrue or PostgREST timed out. The project may be paused, or a recursive RLS policy is exhausting the pool.",
    };
  }

  if (gotrue && !gotrue.ok && (gotrue.status === 401 || gotrue.status === 403 || /api key|jwt|bad_jwt/i.test(gotrue.error || ""))) {
    return {
      diagnosis: "auth_key",
      summary: "GoTrue rejected the API key. Confirm the service-role key belongs to this Stockr project.",
    };
  }

  if (gotrue && !gotrue.ok && (gotrue.status === null || gotrue.status >= 500)) {
    return {
      diagnosis: "gotrue_down",
      summary: `GoTrue is not healthy (${gotrue.error || gotrue.status || "no response"}). Restore the project if it is paused.`,
    };
  }

  if (users && users.present === false && profiles && profiles.present === true) {
    return {
      diagnosis: "wrong_project_profiles",
      summary: "public.profiles exists and stockr_users does not. This is not a Stockr schema — do not run NECalcul8r SQL. Apply supabase/schema.sql on the Stockr project.",
    };
  }

  if (users && users.present === false) {
    return {
      diagnosis: "schema_missing",
      summary: "PostgREST is up but stockr_users is missing from the schema cache. Run supabase/schema.sql in this project's SQL Editor, then NOTIFY pgrst, 'reload schema';",
    };
  }

  if ((users && users.ok === false && users.present !== false) || (sessions && sessions.ok === false && sessions.present !== false)) {
    const detail = users?.error || sessions?.error || "PostgREST error";
    if (/fetch failed|unreachable|ssl|eof|paused/i.test(detail)) {
      return {
        diagnosis: "unreachable",
        summary: "Could not reach PostgREST. Confirm the project is not paused and the URL is https://<ref>.supabase.co.",
      };
    }
    return { diagnosis: "unknown", summary: detail };
  }

  if (users?.present && sessions?.present && gotrue?.ok) {
    return { diagnosis: "ok", summary: "GoTrue, PostgREST, stockr_users, and stockr_sessions are reachable." };
  }

  if (users?.present) {
    return { diagnosis: "ok", summary: "stockr_users is present in PostgREST." };
  }

  return { diagnosis: "unknown", summary: "Supabase answered, but Stockr could not classify the result." };
}

export async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit, timeoutMs = SUPABASE_FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const parent = init?.signal;
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener("abort", () => controller.abort(), { once: true });
  }
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function outcomeFromCatch(started: number, error: unknown): ProbeOutcome {
  const failure = classifyFetchFailure(error);
  return {
    ok: false,
    status: null,
    ms: Date.now() - started,
    error: failure.message,
    code: failure.kind,
  };
}

export async function probeGoTrue(url: string, apiKey: string): Promise<ProbeOutcome> {
  const started = Date.now();
  try {
    const response = await fetchWithTimeout(`${url.replace(/\/$/, "")}/auth/v1/health`, {
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
    const body = (await response.text()).slice(0, 160);
    return {
      ok: response.ok,
      status: response.status,
      ms: Date.now() - started,
      error: response.ok ? undefined : body || `HTTP ${response.status}`,
    };
  } catch (error) {
    return outcomeFromCatch(started, error);
  }
}

export async function probePostgrestTable(
  url: string,
  apiKey: string,
  table: string,
): Promise<TableProbe> {
  const started = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${url.replace(/\/$/, "")}/rest/v1/${encodeURIComponent(table)}?select=id&limit=1`,
      {
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          Prefer: "count=none",
        },
      },
    );
    const body = (await response.text()).slice(0, 220);
    const classified = response.ok
      ? "present"
      : classifyPostgrestTable({
          message: body,
          code: response.headers.get("x-postgrest-error-code") || undefined,
        });
    const missing = classified === "missing";
    const present = response.ok ? true : missing ? false : null;
    return {
      table,
      present,
      ok: response.ok,
      status: response.status,
      ms: Date.now() - started,
      error: response.ok ? undefined : body || `HTTP ${response.status}`,
      code: classified,
    };
  } catch (error) {
    const caught = outcomeFromCatch(started, error);
    return { table, present: null, ...caught };
  }
}

export async function probeStockrSupabase(url: string, apiKey: string) {
  const host = supabaseProjectHost(url);
  const [gotrue, stockrUsers, profiles, stockrSessions] = await Promise.all([
    probeGoTrue(url, apiKey),
    probePostgrestTable(url, apiKey, "stockr_users"),
    probePostgrestTable(url, apiKey, "profiles"),
    probePostgrestTable(url, apiKey, "stockr_sessions"),
  ]);
  const classified = diagnoseStockrSupabase({
    configured: true,
    host,
    gotrue,
    stockrUsers,
    profiles,
    stockrSessions,
  });
  return {
    host,
    expectedHost: EXPECTED_STOCKR_SUPABASE_HOST,
    hostMatchesExpected: host === EXPECTED_STOCKR_SUPABASE_HOST,
    gotrue,
    postgrest: { stockr_users: stockrUsers, profiles, stockr_sessions: stockrSessions },
    ...classified,
  };
}
