import { NextResponse } from "next/server";
import {
  clearPlayPurchase,
  findCompanyByPlayPurchaseToken,
  setCompanyPlan,
  setPlayPurchase,
} from "@/lib/db";
import { verifyGooglePubSubPush } from "@/lib/google-pubsub-auth";
import { verifyPlaySubscription } from "@/lib/play-server";
import { PLAY_PACKAGE, planFromPlayProduct } from "@/lib/play-products";

export const runtime = "nodejs";

type PlayRtdnMessage = {
  packageName?: string;
  subscriptionNotification?: {
    notificationType?: number;
    purchaseToken?: string;
    subscriptionId?: string;
    linkedPurchaseToken?: string;
  };
  testNotification?: { version?: string };
};

export async function POST(request: Request) {
  try {
    if (!(await verifyGooglePubSubPush(request))) {
      return NextResponse.json({ error: "Unauthorized Pub/Sub push." }, { status: 401 });
    }

    const envelope = (await request.json().catch(() => null)) as {
      message?: { data?: string; messageId?: string };
      subscription?: string;
    } | null;
    const encoded = envelope?.message?.data || "";
    if (!encoded) return NextResponse.json({ error: "Missing Pub/Sub message data." }, { status: 400 });

    let notification: PlayRtdnMessage;
    try {
      notification = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PlayRtdnMessage;
    } catch {
      return NextResponse.json({ error: "Invalid Play RTDN payload." }, { status: 400 });
    }

    // Google sends test notifications when a Pub/Sub integration is first configured.
    if (notification.testNotification) return NextResponse.json({ received: true });
    if (notification.packageName !== PLAY_PACKAGE) {
      return NextResponse.json({ received: true, ignored: true });
    }

    const update = notification.subscriptionNotification;
    const purchaseToken = update?.purchaseToken?.trim() || "";
    if (!update || !purchaseToken) {
      return NextResponse.json({ received: true, ignored: true });
    }

    let ownerToken = purchaseToken;
    let company = await findCompanyByPlayPurchaseToken(purchaseToken);
    if (!company && update.linkedPurchaseToken) {
      ownerToken = update.linkedPurchaseToken;
      company = await findCompanyByPlayPurchaseToken(ownerToken);
    }
    if (!company) {
      // The purchase may belong to an account that was deleted or has not yet
      // completed its first verified purchase. Acknowledge to Pub/Sub.
      return NextResponse.json({ received: true, ignored: true });
    }

    const expectedProductId = company.productId || update.subscriptionId || undefined;
    const verified = await verifyPlaySubscription(purchaseToken, expectedProductId);
    if (verified.ok && !verified.unverified && verified.expiresAt && verified.productId) {
      const plan = planFromPlayProduct(verified.productId);
      if (!plan || plan === "starter") {
        await clearPlayPurchase(company.companyId, ownerToken);
        return NextResponse.json({ received: true, revoked: true });
      }
      await setPlayPurchase(company.companyId, {
        productId: verified.productId,
        purchaseToken,
        expiresAt: verified.expiresAt,
      });
      await setCompanyPlan(company.companyId, plan, "active");
      return NextResponse.json({ received: true, renewed: true });
    }

    await clearPlayPurchase(company.companyId, ownerToken);
    return NextResponse.json({ received: true, revoked: true });
  } catch (error) {
    console.error("Google Play RTDN reconciliation failed", error);
    // Pub/Sub retries non-2xx responses.
    return NextResponse.json({ error: "Could not reconcile Google Play subscription." }, { status: 500 });
  }
}
