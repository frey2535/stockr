import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/require-account";
import { getWorkspaceShell } from "@/lib/workspace-data";

export const runtime = "nodejs";

export async function GET() {
  const { account, response } = await requireAccount();
  if (!account) return response;
  try {
    return NextResponse.json({
      workspace: await getWorkspaceShell(account.company.id),
      account,
    });
  } catch (error) {
    console.error("GET /api/workspace", error);
    return NextResponse.json(
      {
        error: "Stockr could not load this company's workspace. Your saved inventory has not been changed. Retry when the connection is restored.",
        code: "WORKSPACE_READ_FAILED",
      },
      { status: 503 },
    );
  }
}
