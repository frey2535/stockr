import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { canChangeBilling } from "@/lib/command-access";
import { getAccount, getCompanyBilling, setStripeSubscription } from "@/lib/db";
import { getStripe, planFromStripePrice } from "@/lib/stripe";
import type { PlanId } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canChangeBilling(account.role)) {
    return NextResponse.json({ error: "Only owners and admins can change the plan." }, { status: 403 });
  }
  const stripe = getStripe();
  if (!stripe) return NextResponse.json({ error: "Stripe is not configured." }, { status: 503 });

  const body = (await request.json().catch(() => null)) as { sessionId?: string } | null;
  if (!body?.sessionId) return NextResponse.json({ error: "Missing session." }, { status: 400 });

  const session = await stripe.checkout.sessions.retrieve(body.sessionId, {
    expand: ["line_items.data.price"],
  });
  if (session.metadata?.companyId !== account.company.id) {
    return NextResponse.json({ error: "This checkout does not belong to this company." }, { status: 403 });
  }
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
    return NextResponse.json({ error: "Checkout payment is not complete." }, { status: 400 });
  }

  const subscriptionId =
    typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  if (!subscriptionId) {
    return NextResponse.json({ error: "Checkout does not contain a subscription." }, { status: 400 });
  }
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.metadata?.companyId !== account.company.id) {
    return NextResponse.json({ error: "This subscription does not belong to this company." }, { status: 403 });
  }

  const plan =
    (session.metadata?.plan as PlanId | undefined) ||
    planFromStripePrice(subscription.items.data[0]?.price?.id);
  if (!plan || plan === "starter") {
    return NextResponse.json({ error: "Could not determine the paid plan." }, { status: 400 });
  }
  if (subscription.status !== "active" && subscription.status !== "trialing") {
    return NextResponse.json({ error: "The subscription is not active yet." }, { status: 409 });
  }

  const billing = await getCompanyBilling(account.company.id);
  if (billing.stripeSubscriptionId && billing.stripeSubscriptionId !== subscription.id) {
    return NextResponse.json({ error: "Another Stripe subscription is already linked to this company." }, { status: 409 });
  }
  const customerId =
    typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
  await setStripeSubscription(account.company.id, {
    customerId,
    subscriptionId: subscription.id,
    plan,
    status: subscription.status as "active" | "trialing",
  });
  return NextResponse.json({
    ok: true,
    account: await getAccount(account.user.id, account.company.id),
  });
}
