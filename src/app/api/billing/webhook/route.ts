import { NextResponse } from "next/server";
import Stripe from "stripe";
import {
  clearStripeSubscription,
  getCompanyBilling,
  setCompanyPlan,
  setStripeSubscription,
} from "@/lib/db";
import { getStripe, planFromStripePrice } from "@/lib/stripe";
import type { PlanId } from "@/lib/types";

export const runtime = "nodejs";

function planFromMetadata(value: unknown): PlanId | null {
  return value === "pro" || value === "fleet" || value === "starter" ? value : null;
}

function subscriptionId(value: string | Stripe.Subscription | null | undefined) {
  return typeof value === "string" ? value : value?.id || "";
}

/**
 * Reconcile against Stripe's current subscription object rather than a delayed
 * webhook snapshot. A company can have only one current subscription ID, so an
 * event from an older subscription cannot overwrite a newer one.
 */
async function syncSubscription(stripe: Stripe, value: string | Stripe.Subscription | null | undefined) {
  const id = subscriptionId(value);
  if (!id) return;

  const subscription = await stripe.subscriptions.retrieve(id);
  const companyId = subscription.metadata?.companyId;
  if (!companyId) return;

  const existing = await getCompanyBilling(companyId);
  if (existing.stripeSubscriptionId && existing.stripeSubscriptionId !== subscription.id) {
    return;
  }

  const plan =
    planFromMetadata(subscription.metadata?.plan) ||
    planFromStripePrice(subscription.items.data[0]?.price?.id);
  const customerId =
    typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;

  if (plan && plan !== "starter" && subscription.status === "active") {
    await setStripeSubscription(companyId, {
      customerId,
      subscriptionId: subscription.id,
      plan,
      status: "active",
    });
    return;
  }
  if (plan && plan !== "starter" && subscription.status === "trialing") {
    await setStripeSubscription(companyId, {
      customerId,
      subscriptionId: subscription.id,
      plan,
      status: "trialing",
    });
    return;
  }

  if (subscription.status === "canceled" || subscription.status === "incomplete_expired") {
    if (existing.stripeSubscriptionId === subscription.id) {
      await clearStripeSubscription(companyId, subscription.id);
    } else if (!existing.stripeSubscriptionId) {
      await setCompanyPlan(companyId, "starter", "past_due");
    }
    return;
  }

  // Keep the subscription ID for payment-recovery states so another checkout
  // cannot accidentally create a second subscription while this one is open.
  await setStripeSubscription(companyId, {
    customerId,
    subscriptionId: subscription.id,
    plan: "starter",
    status: "past_due",
  });
}

async function handleDeletedSubscription(subscription: Stripe.Subscription) {
  const companyId = subscription.metadata?.companyId;
  if (!companyId) return;
  const existing = await getCompanyBilling(companyId);
  if (existing.stripeSubscriptionId && existing.stripeSubscriptionId !== subscription.id) return;
  if (existing.stripeSubscriptionId === subscription.id) {
    await clearStripeSubscription(companyId, subscription.id);
  } else {
    await setCompanyPlan(companyId, "starter", "past_due");
  }
}

export async function POST(request: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!stripe || !secret) {
    return NextResponse.json({ error: "Stripe webhook is not configured." }, { status: 503 });
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature." }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      await syncSubscription(stripe, session.subscription);
    } else if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated"
    ) {
      await syncSubscription(stripe, event.data.object as Stripe.Subscription);
    } else if (event.type === "customer.subscription.deleted") {
      await handleDeletedSubscription(event.data.object as Stripe.Subscription);
    } else if (event.type === "invoice.payment_failed" || event.type === "invoice.payment_succeeded") {
      const invoice = event.data.object as Stripe.Invoice & {
        subscription?: string | Stripe.Subscription | null;
        parent?: {
          subscription_details?: {
            subscription?: string | Stripe.Subscription | null;
          } | null;
        } | null;
      };
      await syncSubscription(
        stripe,
        invoice.subscription || invoice.parent?.subscription_details?.subscription,
      );
    }
  } catch (error) {
    console.error("Stripe subscription reconciliation failed", error);
    // A non-2xx response tells Stripe to retry this event.
    return NextResponse.json({ error: "Could not reconcile the subscription." }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
