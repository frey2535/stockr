import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { canChangeBilling } from "@/lib/command-access";
import { getCompanyBilling } from "@/lib/db";
import { requestOrigin } from "@/lib/request-origin";
import { getStripe } from "@/lib/stripe";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canChangeBilling(account.role)) {
    return NextResponse.json({ error: "Only owners and admins can manage billing." }, { status: 403 });
  }
  const stripe = getStripe();
  if (!stripe) return NextResponse.json({ error: "Stripe is not configured." }, { status: 503 });

  const billing = await getCompanyBilling(account.company.id);
  if (!billing.stripeCustomerId) {
    return NextResponse.json(
      { error: "This company has no linked Stripe customer. Start a new subscription checkout first." },
      { status: 404 },
    );
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: billing.stripeCustomerId,
    return_url: `${requestOrigin(request).origin}/billing`,
  });
  return NextResponse.json({ url: session.url });
}
