# Stockr production-readiness rollout

This document is the release checklist for deploying Stockr to independent customer companies. A successful build is not a production certification.

## Required production database setup

Apply the database SQL in the Stockr Supabase project (`mbejkcomahbckicwpght`, **not** NECalcul8r `gqdxvctvufalunaaopyj`), in this order. Only a dashboard owner can run SQL.

1. Restore the project if it is paused.
2. SQL Editor → paste and run `supabase/schema.sql`
3. `supabase/migrations/20261004_supplier_intelligence.sql`
4. `supabase/migrations/20261204_password_reset_security.sql`
5. `supabase/migrations/20261204_play_purchase_ownership.sql`
6. `supabase/migrations/20261204_stripe_subscription_ownership.sql`
7. `supabase/migrations/20261204_production_health_gate.sql`
8. `notify pgrst, 'reload schema';`

Confirm `GET /api/ready` → `supabase.host` is `mbejkcomahbckicwpght.supabase.co` and `supabase.diagnosis` is not `schema_missing` or `wrong_project_*`.

The schema file contains the atomic inventory, purchase-order, catalog import, reporting, reservations and cycle-count routines. The supplier migration adds the supplier intelligence tables and access policies. The December migrations add atomic password resets, unique Google Play and Stripe subscription ownership, and the production health/security probe.

Configure Google Play real-time developer notifications before production launch:

1. Create a Pub/Sub topic and configure it in the Stockr app's Play Console real-time developer notifications settings.
2. Create a Pub/Sub push subscription targeting `https://stockr.currentflowconsulting.org/api/billing/play/rtdn`.
3. Enable OIDC authentication on the push subscription, select the dedicated service account, and set the OIDC audience to the exact endpoint URL.
4. Set GitHub secrets `STOCKR_PLAY_RTDN_AUDIENCE` and `STOCKR_PLAY_RTDN_SERVICE_ACCOUNT` to those exact values. Grant the Pub/Sub service agent permission to mint OIDC tokens for that service account.

The endpoint verifies Google's JWT signature, issuer, audience, expiry and service-account email, then reconciles the purchase token against the Google Play subscriptions v2 API.

After applying SQL and configuring the live Stripe, Google Play and Resend credentials, call `GET /api/ready`. It must return HTTP 200 with `ok: true`, no missing tables, functions, columns or indexes, no insecure RPC grants, no unsafe anonymous policies, and row-level security enabled on every tenant-owned table.

## Release gates

- CI must pass layout checks, all automated tests, ESLint, TypeScript compilation, and the production build.
- Verify two unrelated staging companies cannot read or mutate each other's inventory, materials, locations, tools, purchase orders, projects, supplier records, requests, or reports.
- Run `supabase/tests/stockr_tenant_isolation.sql` against a disposable/staging Stockr database.
- Verify simultaneous USE operations cannot drive stock negative.
- Verify simultaneous TRANSFER operations debit the source and credit the destination exactly once and create one activity row per successful action.
- Verify replayed inventory and purchase-order receiving requests with the same operation key do not duplicate stock.
- Verify viewer accounts cannot mutate data; technicians can request material; foremen can perform their permitted field operations; warehouse managers can receive but cannot authorize purchasing; inventory admins can manage purchasing.
- Verify a zero physical cycle count clears an inventory row correctly.
- Verify new-company signup creates an isolated empty Starter workspace and invite joins honor seat limits under concurrent requests.
- Verify Stripe live checkout, webhook reconciliation, failed payment, cancellation, trial and renewal lifecycle.
- Verify Google Play purchase verification, restore, renewal, expiry and cancellation against the Stockr package.
- Verify password reset links are single-use and revoke all existing sessions.
- Verify transactional email delivery with the production sender domain.
- Verify backup/restore from a real backup, including a full restore into a separate staging project.
- Load test concurrent users across multiple tenants using production-like catalog sizes and transaction volume.
- Test the primary workflows on supported iOS/Android devices, low-bandwidth connections, and after app upgrades.

## Current known release blockers

- A live staging Supabase project has not been exercised by this chat. Cross-tenant, concurrent transaction, RLS, billing and restore tests must run against the actual staging database.
- The production health SQL migrations must be applied before the health endpoint can pass.
- A verified backup/restore drill and representative concurrent load test have not been performed.
- Scanner offline writes are now partitioned by signed-in user and company, and stale state writes are rejected after workspace switches. Legacy unscoped queue entries are deliberately held for manual reconciliation. Full offline replay, multi-device conflict resolution, low-connectivity recovery and device-upgrade testing remain unverified.
- Customer support, incident response, data retention, privacy terms, service-level commitments and onboarding material need business-owner approval before a broad commercial launch.

## Release policy

Do not merge/deploy for unrestricted commercial use until every release gate above is evidenced. Do not use real customer inventory as a test fixture. Use separate staging companies and disposable test data.
