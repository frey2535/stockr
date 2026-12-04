import { NextResponse } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { canChangeBilling } from "@/lib/command-access";
import { getAccount, setCompanyPlan, setPlayPurchase } from "@/lib/db";
import { PLAY_PACKAGE, planFromPlayProduct } from "@/lib/play-products";
import { verifyPlaySubscription } from "@/lib/play-server";

export const runtime = "nodejs";


export async function POST(request: Request) {
  const account = await getCurrentAccount();
  if (!account) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canChangeBilling(account.role)) {
    return NextResponse.json({ error: "Only owners and admins can change the plan." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    productId?: string;
    purchaseToken?: string;
  } | null;
  const productId = body?.productId?.trim() || "";
  const purchaseToken = body?.purchaseToken?.trim() || "";
  const plan = planFromPlayProduct(productId);
  if (!plan || plan === "starter") {
    return NextResponse.json({ error: "Unknown Play product." }, { status: 400 });
  }
  if (!purchaseToken) {
    return NextResponse.json({ error: "A Play purchase token is required." }, { status: 400 });
  }

  const verified = await verifyPlaySubscription(productId, purchaseToken);
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error }, { status: 400 });
  }

  await setCompanyPlan(account.company.id, plan);
  await setPlayPurchase(account.company.id, {
    productId,
    purchaseToken,
    expiresAt: verified.expiresAt,
  });
  return NextResponse.json({
    ok: true,
    provider: "play",
    unverified: verified.unverified || false,
    account: await getAccount(account.user.id, account.company.id),
  });
}
