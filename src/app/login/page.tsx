import { eq } from "drizzle-orm";
import { LoginForm } from "@/components/auth/login-form";
import { db } from "@/db";
import { user } from "@/db/schema";
import {
  defaultDemoAccount,
  demoSignInAccounts,
} from "@/lib/auth/demo-accounts";

// Read at request time so DEMO_PREFILL and AUTH_SCOPE toggle without a rebuild.
export const dynamic = "force-dynamic";

/** Emails that can sign in now (a demo reset removes the nurse logins). */
function activeEmails(): string[] {
  return db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.isActive, true))
    .all()
    .map((row) => row.email);
}

export default function LoginPage() {
  const prefill = process.env.DEMO_PREFILL === "true";
  const demoAccounts = prefill
    ? demoSignInAccounts(process.env, activeEmails())
    : [];
  const preselected = defaultDemoAccount(demoAccounts);
  return (
    <LoginForm
      defaultEmail={preselected?.email ?? ""}
      defaultPassword={preselected?.password ?? ""}
      demoAccounts={demoAccounts}
      managerViewOpen={
        process.env.AUTH_ENABLED === "true" &&
        process.env.AUTH_SCOPE === "nurse_only"
      }
    />
  );
}
