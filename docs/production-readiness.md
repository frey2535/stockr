# Stockr production-readiness rollout

This document is the release checklist for deploying Stockr to independent customer companies. A successful build is not a production certification.

## Required production database setup

Apply the database SQL in the Stockr Supabase project, in this order. Do not skip migrations or apply them to another app's Supabase project.

1. `supabase/schema.sql`
2. `supabase/migrations/20261004_inventory_runtime.sql`
3. `supabase/migrations/20261004_supplier_intelligence.sql`
4. `supabase/migrations/20261011_atomic_inventory_idempotency.sql`
5. `supabase/migrations/20261011_dashboard_scale.sql`
6. `supabase/migrations/20261011_enterprise_catalog_import.sql`
7. `supabase/migrations/20261011_purchasing_integrity.sql`
8. `supabase/migrations/20261011_reports_catalog_scale.sql`
9. `supabase/migrations/20261011_reservation_cycle_integrity.sql`
10. `supabase/migrations/20261015_procurement_quote.sql`
11. `supabase/migrations/20261204_password_reset_security.sql`
12. `supabase/migrations/20261204_play_purchase_ownership.sql`
13. `supabase/migrations/20261204_stripe_subscription_ownership.sql`
14. `supabase/migrations/20261204_production_health_gate.sql`

The `20261015_dayone_catalog_*` migrations are a separate Day One Electric tenant-specific import. Do not run them as a global seed for all Stockr customers. The atomic company-deletion migration added by PR #95 must be applied after that PR is merged.

## Production backup and restore standard

A production database is not considered backed up until the actual Stockr Supabase plan, backup retention, latest recovery point, and a restore drill have been checked in the Supabase Dashboard.

Supabase's current documented defaults:
- Free projects do not receive automatic downloadable database backups.
- Pro projects receive daily backups with 7 days of retention.
- Team projects receive daily backups with 14 days of retention.
- Enterprise projects receive daily backups with up to 30 days of retention.
- PITR is an additional paid add-on for paid plans. Enabling PITR replaces daily backups; do not assume both are running.
- Supabase database backups do not include Storage API object contents.
- Backups retained inside the project are not an independent off-site copy if the project itself is deleted.

Required operational controls before commercial launch:
1. Confirm the production project is on a plan with automatic backups, or implement scheduled encrypted logical exports if it is not.
2. Record the current backup/PITR configuration, retention window, latest available recovery point, and owner responsible for checking it.
3. Maintain an encrypted copy outside the production Supabase project for disaster scenarios affecting the project itself.
4. Back up any Storage API objects separately if Stockr begins storing customer files there.
5. Restore a recent backup into a separate disposable Supabase project. Never test a restore by overwriting production.
6. Verify company rows, memberships, catalog, inventory, transactions, suppliers, procurement requests, purchase orders and billing references after restore.
7. Record restore duration and data-loss window, then repeat the drill periodically.

Supabase documentation: https://supabase.com/docs/guides/platform/backups

PITR pricing is usage-based and is not covered by the spend cap. Obtain owner approval before enabling it or incurring backup add-on costs: https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery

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
- Production Supabase plan, daily backup/PITR setting, retention, latest recovery point, off-site backup, and restore result are not verified by this repository. Confirm them in the Supabase Dashboard and attach the restore-drill evidence before release.
- Supabase backups do not include Storage API object contents; maintain a separate object backup if customer files are stored there.
- Android release builds now require an existing upload keystore and key.properties. Create the first key intentionally with npm run android:keystore, back it up securely, and never let a routine release build generate a replacement.
- Scanner offline writes are now partitioned by signed-in user and company, and stale state writes are rejected after workspace switches. Legacy unscoped queue entries are deliberately held for manual reconciliation. Full offline replay, multi-device conflict resolution, low-connectivity recovery and device-upgrade testing remain unverified.
- Customer support, incident response, data retention, privacy terms, service-level commitments and onboarding material need business-owner approval before a broad commercial launch.

## Release policy

Do not merge/deploy for unrestricted commercial use until every release gate above is evidenced. Do not use real customer inventory as a test fixture. Use separate staging companies and disposable test data.
