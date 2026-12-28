# Stockr

Multi-tenant field inventory for warehouses and service fleets. Each company gets its own workspace, team, and plan. Scan barcodes, move material between shops and trucks, receive purchase orders, and export valuation, usage, and shrinkage reports.

Company data belongs in **Stockr’s own Supabase project** (Postgres). Do not reuse the NECalcul8r or The Truth project — those apps have their own databases. The browser only loads the current page of inventory, activity, or catalog — not the whole company. If Supabase keys are missing, the app falls back to a local SQLite file (`data/stockr.db`) so preview still works. Production must use Supabase. PWA and web checkout use Stripe when `STRIPE_SECRET_KEY` and price IDs are set; the Android app uses Google Play Billing. Production refuses a paid upgrade if those providers are not configured.

## GitHub

Public repo: [github.com/frey2535/stockr](https://github.com/frey2535/stockr)

Open a pull request for app changes. GitHub Actions runs lint and `next build` on every PR (`.github/workflows/ci.yml`). Merging to `main` deploys this Next.js app to Cloudflare Pages project `stockr` (`.github/workflows/deploy.yml`). Do not pick the Webpack, Deno, or Jekyll Action templates. There is no Base44 or Vite deploy path.

## Run locally

```bash
npm install
npm run dev
```

Open **http://127.0.0.1:43151** for local preview.

Production hostname is **https://stockr.currentflowconsulting.org**. Point that name at this app (CNAME or A record) and serve it over HTTPS so camera scanning and session cookies work.

### Demo company

Local preview can seed Summit Electric when `STOCKR_ENABLE_DEMO=1`. The homepage shows those credentials only when `NEXT_PUBLIC_STOCKR_DEMO=1`. Production does not create or advertise a public demo tenant.

### Platform owner

`currentflowconsultingllc@gmail.com` and `marcus.a.frey@gmail.com` are CurrentFlow platform owners. They are created on boot only when `PLATFORM_OWNER_PASSWORD` is set (GitHub / Pages secret). After sign-in they open **Platform** (`/admin`).

### New company

Sign up from the marketing page to create an empty Starter workspace (2 locations, 50 materials, 2 seats). Invite a teammate from **Settings** and have them join with the code on `/signup`.

## Plans

| Plan    | Price | Locations | Materials | Seats |
| ------- | ----- | --------- | --------- | ----- |
| Starter | $0    | 2         | 50        | 2     |
| Pro     | $49   | 15        | 2,000     | 15    |
| Fleet   | $149  | Unlimited | Unlimited | Unlimited |

Upgrade from **Billing**. Web/PWA users pay with Stripe Checkout. The Play Store app uses Google Play Billing (`stockr_pro` / `stockr_fleet`). Local preview can set `STOCKR_ALLOW_MOCK_BILLING=1` to test plan limits without charging.

## What is included

- **Marketing, login, signup** — company workspace or join via invite code
- **Dashboard** — on-hand totals, estimated value, low-stock alerts, recent activity
- **Scanner** — camera barcode (Chromium `BarcodeDetector`), manual lookup, and plain-English actions (`add 25 screws to Main Warehouse`)
- **Inventory** — quantities by location, use / transfer / add / adjust / shrink from each row, plus bulk operations
- **Locations** — warehouses and vehicles
- **Tools** — tools assigned to a warehouse or vehicle
- **Transfers & Activity Log** — full audit trail with CSV export and bulk moves
- **Catalog** — materials, barcodes, reorder points, printable CODE128 labels, camera/CSV bulk create
- **Purchase Orders** — draft through received, cancel and delete, camera receive, bulk line create when an item is not in the catalog
- **Reports** — valuation by location, usage by project, shrinkage
- **Billing** — Stripe for PWA/web, Google Play Billing for the Android app
- **Settings** — branding, team list, invite codes, Buildr company ID sync into the Use-material project dropdown

Camera scanning needs HTTPS or `localhost` and a browser that implements `BarcodeDetector`. Demo barcodes include `012345678901` (3/4" EMT) and `099887766554` (screws).

## Domain

Canonical host: **stockr.currentflowconsulting.org**

```bash
NEXT_PUBLIC_STOCKR_HOST=stockr.currentflowconsulting.org
NEXT_PUBLIC_APP_URL=https://stockr.currentflowconsulting.org
```

On production (`next start` or Vercel), session cookies are marked `Secure` and scoped to that host. Local `npm run dev` keeps host-only cookies so http://127.0.0.1:43151 still signs in.

## Supabase

Create a **dedicated Supabase project for Stockr** (CurrentFlow Consulting org is fine; the project must not be NECalcul8r or The Truth).

Live Stockr project: **`mbejkcomahbckicwpght`** at `https://mbejkcomahbckicwpght.supabase.co`. Do **not** use NECalcul8r (`gqdxvctvufalunaaopyj`).

### Dashboard SQL (only the project owner can run this)

1. Open [Stockr project](https://supabase.com/dashboard/project/mbejkcomahbckicwpght).
2. If the banner says the project is **paused**, click **Restore project** and wait until the API URL answers again.
3. Confirm **Project Settings → API → Project URL** is exactly `https://mbejkcomahbckicwpght.supabase.co` (not a dashboard URL, not NECalcul8r).
4. Copy the **service_role** key (server only). Put it in GitHub Actions secrets `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` and the Cloudflare Pages project `stockr`.
5. **SQL Editor → New query**. Paste **only** [`supabase/schema.sql`](supabase/schema.sql) from this repo. Run. It creates `stockr_*` tables and deny-all RLS for `anon` / `authenticated`. Stockr’s Next.js server uses the service role, which bypasses RLS. The browser never talks to PostgREST.
6. In a new query, run these files in order (each is safe to re-run):
   1. [`supabase/migrations/20261004_supplier_intelligence.sql`](supabase/migrations/20261004_supplier_intelligence.sql)
   2. [`supabase/migrations/20261204_password_reset_security.sql`](supabase/migrations/20261204_password_reset_security.sql)
   3. [`supabase/migrations/20261204_play_purchase_ownership.sql`](supabase/migrations/20261204_play_purchase_ownership.sql)
   4. [`supabase/migrations/20261204_stripe_subscription_ownership.sql`](supabase/migrations/20261204_stripe_subscription_ownership.sql)
   5. [`supabase/migrations/20261204_production_health_gate.sql`](supabase/migrations/20261204_production_health_gate.sql)
7. New query: `notify pgrst, 'reload schema';` then Run.
8. Open `https://stockr.currentflowconsulting.org/api/ready`. `supabase.diagnosis` must not be `schema_missing`, `wrong_project_profiles`, or `wrong_project_necalcul8r`. After deploy, sign-in should return JSON `401` for a wrong password, not an empty `500`.

`/api/ready` reports whether billing and Stockr tables are live. It does **not** use `public.profiles`. If you see `type "public.profiles" does not exist` / `actor public.profiles`, you pasted a NECalcul8r fix — stop and run this repo’s schema instead.

1. **Project Settings → API**: copy this Stockr project’s URL and the **service role** key (server only, never ship it to the browser)
2. Put them in `.env.local`:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_STOCKR_PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
```

3. Restart the app. Settings will say the workspace database is Supabase. The demo company is created there on first boot if it does not exist.

Invite codes are indexed by code, so joining a company does not scan every tenant.

## Deploy (GitHub PR → Cloudflare)

Same loop as The Truth: open a PR, merge `main`, Actions publishes the site.

1. **CI** (every PR and every push to `main`) — lint + `next build`
2. **Deploy** (push to `main` only) — OpenNext build, then `scripts/pages-deploy.sh` uploads to Pages project **`stockr`**. That script lifts `.open-next/assets/_next` to the site root and writes `_routes.json` so CSS/JS are not swallowed by `_worker.js`.

Add these GitHub Actions secrets (repo **Settings → Secrets and variables → Actions**):

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Same Pages token The Truth uses |
| `CLOUDFLARE_ACCOUNT_ID` | Same account as The Truth |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://YOUR_REF.supabase.co` (not the dashboard URL) |
| `SUPABASE_SERVICE_ROLE_KEY` | Stockr service-role key (server only) |
| `STRIPE_SECRET_KEY` | Stripe secret or restricted key for PWA checkout |
| `STRIPE_WEBHOOK_SECRET` | Webhook signing secret for `/api/billing/webhook` |
| `STRIPE_PRICE_PRO` / `STRIPE_PRICE_FLEET` | Recurring Price IDs |

CI and Deploy turn off automatic Git builds on Pages project `stockr`. Actions uploads the Next.js build; do not reconnect the old Vite/Base44 Git builder.

Custom domain: `stockr.currentflowconsulting.org` → the production alias Deploy prints (today `stockr-unm.pages.dev`). Do **not** point it at the old Vite host `stockr.pages.dev`, at `frey2535.github.io`, or at `cname.vercel-dns.com`. Grey-cloud CNAME.

Keep the service role key on the server only. Use real Stripe when you are ready to charge.

## Google Play and selling outside the store

Package name (type this in Play Console, never change it):

```
org.currentflowconsulting.stockr
```

The Android app is a Capacitor wrapper that opens the live site. PWA and web users subscribe with Stripe. The Play build uses Google Play Billing products `stockr_pro` and `stockr_fleet` (implement the `PlayBilling` Capacitor plugin on the native side). Preview without Stripe or Play credentials still activates a plan so limits can be tested.

### One-time machine setup

```bash
npm install
npm run android:sdk
npm run android:keystore
```

Back up `android/keystore/` (the `.jks` and `key.properties`). If you lose that folder you cannot update the Play app.

### Build files

```bash
npm run android:bundle   # dist/android/stockr-release.aab  → upload in Play Console
npm run android:apk      # public/downloads/stockr.apk     → sideload / website
```

Play listing copy, privacy URL, and screenshot notes: [`store/google-play/LISTING.md`](store/google-play/LISTING.md).

### Sell without Play

1. Create the company and pick a plan at `/signup` and `/billing` (or `/download`).
2. Install the APK from `/download` (allow unknown sources) or use the browser.
3. Privacy and terms for stores and sideload: `/privacy` and `/terms`.

The website must be live on HTTPS (`stockr.currentflowconsulting.org`) before the Android wrapper is useful on a phone.
