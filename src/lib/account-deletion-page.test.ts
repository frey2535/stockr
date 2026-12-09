import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../app/delete-account/page.tsx", import.meta.url), "utf8");
const form = readFileSync(new URL("../components/delete-account-form.tsx", import.meta.url), "utf8");
const listing = readFileSync(new URL("../../store/google-play/LISTING.md", import.meta.url), "utf8");

test("public account deletion page routes signed-out users through login and back", () => {
  assert.match(page, /\/login\?next=%2Fdelete-account/);
  assert.match(page, /account\.role !== "owner"/);
});

test("account deletion page uses the authenticated owner API and exact company confirmation", () => {
  assert.match(form, /\/api\/account\/delete/);
  assert.match(form, /confirm: confirmation/);
  assert.match(form, /confirmation !== companyName/);
  assert.match(page, /Stripe or Google Play subscription must be cancelled/);
});

test("Google Play listing declares a public account deletion URL", () => {
  assert.match(listing, /https:\/\/stockr\.currentflowconsulting\.org\/delete-account/);
});
