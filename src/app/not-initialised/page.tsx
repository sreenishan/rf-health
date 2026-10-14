import Link from "next/link";
import { redirect } from "next/navigation";
import { DatabaseZap } from "lucide-react";
import { databaseInitialised } from "@/lib/db/bootstrap";
import { buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

/**
 * Shown instead of seeding when the database is empty and this deployment does
 * not allow seeding from a request (HMIS-158): no HMS_ALLOW_SEED=1, or marked
 * production. Public, like the sign-in page (there are no logins yet), and it
 * shows no data. Once the database is set up it simply goes to sign-in.
 */
export default async function NotInitialisedPage() {
  if (await databaseInitialised()) redirect("/login");

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-3 px-[16px] py-[32px]">
      <section className="w-full max-w-[560px] rounded-[12px] border border-line bg-white p-[24px] shadow-[var(--shadow-card)] sm:p-[32px]">
        <DatabaseZap size={28} strokeWidth={1.75} aria-hidden className="text-ink-3" />
        <h1 className="mt-[12px] text-[22px] font-semibold leading-[1.25] tracking-[-0.02em] text-ink">
          RF Health is not set up yet
        </h1>
        <p className="mt-[8px] text-[13.5px] leading-[21px] text-ink-2">
          This deployment&apos;s database has no hospital set up, and it is not set up automatically. Nothing has
          been created.
        </p>
        <p className="mt-[16px] text-[13px] font-semibold text-ink">To set it up</p>
        <ol className="mt-[6px] list-decimal space-y-[6px] pl-[20px] text-[13px] leading-[20px] text-ink-2">
          <li>
            Against this deployment&apos;s database, run <code className="font-mono text-[12.5px]">npm run db:migrate</code>{" "}
            and then <code className="font-mono text-[12.5px]">npm run db:seed</code>.
          </li>
          <li>
            To give the seeded logins a starting password, set{" "}
            <code className="font-mono text-[12.5px]">HMS_SEED_PASSWORD</code> before seeding. Each login must change it
            at its first sign-in. Without it, sign in with demo mode and set passwords in Masters, Users &amp; Roles.
          </li>
          <li>
            On a local or demo deployment only, <code className="font-mono text-[12.5px]">HMS_ALLOW_SEED=1</code> seeds
            an empty database on the next visit instead. A deployment marked{" "}
            <code className="font-mono text-[12.5px]">HMS_ENV=production</code> never seeds itself.
          </li>
        </ol>
        <div className="mt-[24px] border-t border-line pt-[16px]">
          <Link href="/login" className={buttonVariants({ variant: "secondary" })}>
            Check again
          </Link>
        </div>
      </section>
    </main>
  );
}
