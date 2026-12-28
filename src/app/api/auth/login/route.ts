import { NextResponse } from "next/server";
import { applySessionCookie } from "@/lib/auth";
import { createSession, getAccount, verifyPassword } from "@/lib/db";
import { platformHomePath } from "@/lib/platform";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { isFormRequest, requestOrigin } from "@/lib/request-origin";
import { publicSignInError } from "@/lib/sign-in-error";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return NextResponse.redirect(new URL("/login", requestOrigin(request)), 303);
}

export async function POST(request: Request) {
  const form = isFormRequest(request);
  let email = "";
  let password = "";
  let nextPath = "/dashboard";

  try {
    const limited = await rateLimit(clientKey(request, "login"), 12, 15 * 60 * 1000);
    if (!limited.ok) {
      return NextResponse.json({ error: "Too many sign-in attempts. Try again later." }, { status: 429 });
    }

    if (form) {
      const data = await request.formData().catch(() => null);
      email = String(data?.get("email") || "");
      password = String(data?.get("password") || "");
      const next = String(data?.get("next") || "/dashboard");
      nextPath = next.startsWith("/") ? next : "/dashboard";
    } else {
      const body = (await request.json().catch(() => null)) as {
        email?: string;
        password?: string;
        next?: string;
      } | null;
      email = body?.email || "";
      password = body?.password || "";
      if (body?.next?.startsWith("/")) nextPath = body.next;
    }

    const match = await verifyPassword(email, password);
    if (!match) {
      if (form) {
        const url = new URL("/login", requestOrigin(request));
        url.searchParams.set("error", "1");
        if (nextPath !== "/dashboard") url.searchParams.set("next", nextPath);
        return NextResponse.redirect(url, 303);
      }
      return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
    }

    const session = await createSession(match.userId, match.companyId);
    const account = await getAccount(match.userId, match.companyId);
    const destination =
      nextPath !== "/dashboard" ? nextPath : account?.platformOwner ? platformHomePath() : "/dashboard";
    const response = form
      ? NextResponse.redirect(new URL(destination, requestOrigin(request)), 303)
      : NextResponse.json({ ok: true, next: destination });
    await applySessionCookie(response, session.id, session.expiresAt);
    return response;
  } catch (error) {
    console.error("POST /api/auth/login", error);
    if (form) {
      const url = new URL("/login", requestOrigin(request));
      url.searchParams.set("error", "unavailable");
      if (nextPath !== "/dashboard") url.searchParams.set("next", nextPath);
      return NextResponse.redirect(url, 303);
    }
    return NextResponse.json({ error: publicSignInError(error) }, { status: 503 });
  }
}
