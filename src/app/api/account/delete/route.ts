import { NextResponse } from "next/server";
import { clearSessionCookie, getCurrentAccount } from "@/lib/auth";
import {
  deleteCompanyWorkspace,
  getCompanyBilling,
} from "@/lib/db";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { getStripe } from "@/lib/stripe";
import { cancelPlaySubscription } from "@/lib/play-server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (account.role !== "owner") {
    return NextResponse.json({ error: "Only the company owner can delete this workspace." }, { status: 403 });
  }
  const limited = await rateLimit(clientKey(request, `delete:${account.company.id}`), 3, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: "Too many delete attempts." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as { confirm?: string } | null;
  if (body?.confirm !== account.company.name) {
    return NextResponse.json({ error: "Type the company name to confirm deletion." }, { status: 400 });
  }

  // Never delete a workspace while its paid subscription can continue renewing.
  const billing = await getCompanyBilling(account.company.id);
  try {
    if (billing.stripeSubscriptionId) {
      const stripe = getStripe();
      if (!stripe) {
        return NextResponse.json(
          { error: "Stripe credentials are unavailable. The workspace was not deleted and the subscription remains unchanged." },
          { status: 503 },
        );
      }
      const subscription = await stripe.subscriptions.retrieve(billing.stripeSubscriptionId);
      if (subscription.status !== "canceled" && subscription.status !== "incomplete_expired") {
        await stripe.subscriptions.cancel(billing.stripeSubscriptionId);
      }
    }

    if (billing.playPurchaseToken) {
      if (!billing.playExpiresAt) {
        throw new Error(
          "The Google Play subscription expiration is unknown. Support must verify or cancel the subscription before deleting this workspace.",
        );
      }
      if (new Date(billing.playExpiresAt).getTime() > Date.now()) {
        if (!billing.playProductId) {
          throw new Error("The Google Play product ID is missing. Support must repair billing before deleting this workspace.");
        }
        await cancelPlaySubscription(billing.playPurchaseToken);
      }
    }
  } catch (error) {
    console.error("Subscription cancellation before workspace deletion failed", error);
    return NextResponse.json(
      {
        error: error instanceof Error
          ? `The subscription could not be cancelled, so the workspace was not deleted: ${error.message}`
          : "The subscription could not be cancelled, so the workspace was not deleted.",
      },
      { status: 502 },
    );
  }

  await deleteCompanyWorkspace(account.company.id, account.user.id);
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
