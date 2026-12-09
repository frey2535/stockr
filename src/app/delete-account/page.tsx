import Link from "next/link";
import { MarketingFooter } from "@/components/marketing-footer";
import { MarketingHeader } from "@/components/marketing-header";
import { DeleteAccountForm } from "@/components/delete-account-form";
import { getCurrentAccount } from "@/lib/auth";
import { LEGAL_ENTITY, SUPPORT_EMAIL } from "@/lib/site";

export const metadata = {
  title: "Delete your Stockr account",
  description: "Request deletion of your Stockr company workspace and account.",
};

export default async function DeleteAccountPage() {
  const account = await getCurrentAccount();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <MarketingHeader signedIn={Boolean(account)} />
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-16">
        <div className="space-y-3">
          <p className="text-sm font-semibold text-primary">Account and data controls</p>
          <h1 className="text-3xl font-extrabold">Delete your Stockr account</h1>
          <p className="text-muted-foreground">
            Company owners can permanently delete their Stockr company workspace from this page.
            The request requires an active sign-in and exact company-name confirmation.
          </p>
        </div>

        {!account ? (
          <section className="space-y-3 rounded-xl border border-border bg-card p-6">
            <h2 className="text-lg font-semibold">Sign in to continue</h2>
            <p className="text-sm text-muted-foreground">
              Sign in with the account that owns the company you want to delete. You will return
              to this page after signing in.
            </p>
            <Link className="text-primary underline" href="/login?next=%2Fdelete-account">
              Sign in to request account deletion
            </Link>
          </section>
        ) : account.role !== "owner" ? (
          <section className="space-y-3 rounded-xl border border-border bg-card p-6">
            <h2 className="text-lg font-semibold">Company owner action required</h2>
            <p className="text-sm text-muted-foreground">
              You are signed in to {account.company.name}, but only that company's owner can
              permanently delete its workspace. Contact the owner or {SUPPORT_EMAIL} for help
              with an account deletion request.
            </p>
          </section>
        ) : (
          <section className="space-y-4 rounded-xl border border-destructive/30 bg-card p-6">
            <h2 className="text-lg font-semibold">Delete {account.company.name}</h2>
            <p className="text-sm text-muted-foreground">
              This permanently removes the company's Stockr inventory, catalog, locations,
              activity, purchasing, supplier records, team memberships, and workspace. Any active
              Stripe or Google Play subscription must be cancelled before deletion can complete.
              This action cannot be undone.
            </p>
            <DeleteAccountForm companyName={account.company.name} />
          </section>
        )}

        <p className="text-xs text-muted-foreground">
          {LEGAL_ENTITY} · Need help? <a className="text-primary underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        </p>
      </main>
      <MarketingFooter />
    </div>
  );
}
