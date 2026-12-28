import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { canChangeBilling } from "@/lib/command-access";
import {
  getAccount,
  getCompanyBilling,
  setCompanyPlan,
} from "@/lib/db";
import { PLANS } from "@/lib/plans";
import { allowMockBilling } from "@/lib/production";
import { requestOrigin } from "@/lib/request-origin";
import { checkoutIntegrationId, getStripe, stripeConfigured, stripePriceId } from "@/lib/stripe";
import type { PlanId } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canChangeBilling(account.role)) {
    return NextResponse.json({ error: "Only owners and admins can change the plan." }, { status: 403 });
  }
  if (request.headers.get("x-stockr-client") === "play") {
    return NextResponse.json(
      { error: "Use Google Play Billing in the Play Store app." },
      { status: 400 },
    );
  }

  const body = (await request.json().catch(() => null)) as { plan?: PlanId } | null;
  const plan = PLANS.find((row) => row.id === body?.plan);
  if (!plan) return NextResponse.json({ error: "Unknown plan." }, { status: 400 });

  const billing = await getCompanyBilling(account.company.id);
  const playPurchaseActive = Boolean(
    billing.playPurchaseToken &&
      billing.playExpiresAt &&
      new Date(billing.playExpiresAt).getTime() > Date.now(),
  );
  if (playPurchaseActive) {
    return NextResponse.json(
      { error: "This workspace is billed through Google Play. Manage or cancel the subscription in Google Play before changing billing providers." },
      { status: 409 },
    );
  }

  if (plan.id === "starter") {
    if (billing.stripeSubscriptionId) {
      return NextResponse.json(
        { error: "A Stripe subscription is still active. Cancel it through Manage Stripe Subscription; Stockr cannot cancel a paid subscription by changing the local plan." },
        { status: 409 },
      );
    }
    await setCompanyPlan(account.company.id, "starter");
    return NextResponse.json({
      ok: true,
      account: await getAccount(account.user.id, account.company.id),
    });
  }

  if (account.company.plan !== "starter" && !billing.stripeSubscriptionId) {
    return NextResponse.json(
      { error: "This workspace already has a paid plan but no verified billing subscription is linked. Contact support before starting another subscription to avoid duplicate charges." },
      { status: 409 },
    );
  }

  const stripe = getStripe();
  const priceId = stripePriceId(plan.id);
  if (stripe && priceId && stripeConfigured()) {
    const origin = requestOrigin(request).origin;
    if (billing.stripeSubscriptionId) {
      if (!billing.stripeCustomerId) {
        return NextResponse.json(
          { error: "The existing Stripe subscription is missing its customer record. Contact support to repair billing before changing plans." },
          { status: 409 },
        );
      }
      const portal = await stripe.billingPortal.sessions.create({
        customer: billing.stripeCustomerId,
        return_url: `${origin}/billing`,
      });
      return NextResponse.json({
        ok: true,
        url: portal.url,
        provider: "stripe_portal",
        message: "Use the Stripe portal to change your existing subscription.",
      });
    }

    const customerOptions = billing.stripeCustomerId
      ? { customer: billing.stripeCustomerId }
      : { customer_email: account.user.email };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      ...customerOptions,
      client_reference_id: account.company.id,
      metadata: {
        companyId: account.company.id,
        userId: account.user.id,
        plan: plan.id,
      },
      subscription_data: {
        metadata: {
          companyId: account.company.id,
          plan: plan.id,
        },
      },
      success_url: `${origin}/billing?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/billing`,
      integration_identifier: checkoutIntegrationId(),
    });
    return NextResponse.json({ ok: true, url: session.url, provider: "stripe" });
  }

  if (!allowMockBilling()) {
    return NextResponse.json(
      { error: "Card checkout is not configured. Use the website with Stripe, or the Android app with Google Play." },
      { status: 503 },
    );
  }

  await setCompanyPlan(account.company.id, plan.id);
  return NextResponse.json({
    ok: true,
    mock: true,
    account: await getAccount(account.user.id, account.company.id),
  });
}
