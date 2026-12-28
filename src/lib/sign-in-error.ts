export function publicSignInError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  const lower = message.toLowerCase();
  if (/supabase is not configured/i.test(message)) {
    return "Stockr cannot sign you in because the company database is not configured.";
  }
  if (/aborted|timed out|timeout/i.test(lower) || (error instanceof Error && error.name === "AbortError")) {
    return "Stockr cannot sign you in because the company database timed out. Try again in a moment.";
  }
  if (
    /could not find the table|schema cache|stockr_users|look up user|look up membership|create session/i.test(
      lower,
    )
  ) {
    return "Stockr cannot sign you in because the company database is unavailable. Try again in a moment.";
  }
  return "Stockr cannot complete sign-in right now. Try again in a moment.";
}

export function loginPageError(params: URLSearchParams, buildrMessage: (reason: string) => string) {
  const error = params.get("error");
  if (!error) return "";
  if (error === "buildr_sso") return buildrMessage(params.get("reason") || "");
  if (error === "unavailable") {
    return "Stockr cannot complete sign-in right now. The company database is unavailable. Try again in a moment.";
  }
  return "Email or password is incorrect.";
}
