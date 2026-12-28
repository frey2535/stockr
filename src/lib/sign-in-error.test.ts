import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loginPageError, publicSignInError } from "./sign-in-error.ts";

describe("sign-in errors", () => {
  it("does not turn a database outage into an incorrect-password message", () => {
    assert.match(publicSignInError(new Error("Look up user: Could not find the table 'public.stockr_users' in the schema cache")), /database is unavailable/);
    assert.match(publicSignInError(new Error("Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")), /not configured/);
    const timeout = new Error("The operation was aborted");
    timeout.name = "AbortError";
    assert.match(publicSignInError(timeout), /timed out/);
    assert.match(publicSignInError(new Error("boom")), /cannot complete sign-in/);
  });

  it("shows a database outage on the login page instead of a credential error", () => {
    assert.match(loginPageError(new URLSearchParams("error=unavailable"), () => "sso"), /database is unavailable/);
    assert.equal(loginPageError(new URLSearchParams("error=1"), () => "sso"), "Email or password is incorrect.");
    assert.equal(loginPageError(new URLSearchParams("error=buildr_sso&reason=expired"), (reason) => `sso:${reason}`), "sso:expired");
  });
});
