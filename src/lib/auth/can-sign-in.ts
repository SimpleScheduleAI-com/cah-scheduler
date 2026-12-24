import { db } from "@/db";
import { user } from "@/db/schema";
import { eq } from "drizzle-orm";

/** The nurses with an active sign-in: the only ones the app can ask on their own page. */
export const staffWhoCanSignIn = (): string[] =>
  db
    .select({ staffId: user.staffId })
    .from(user)
    .where(eq(user.isActive, true))
    .all()
    .flatMap((u) => u.staffId ?? []);
