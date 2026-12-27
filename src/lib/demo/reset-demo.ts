import fs from "fs";
import path from "path";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { provisionAuthUsers } from "@/lib/auth/provision-users";
import { clearAllData } from "@/lib/db/clear-all-data";

// Reset epoch: written on every reset, surfaced via GET /api/demo/status so
// browsers can drop their stale client-side onboarding flags (fcg:* in
// localStorage survives server wipes — a returning tester would otherwise see
// a half-completed Getting Started checklist on an empty hospital). Lives next
// to the DB file so it persists across deploys on the mounted volume.
function epochPath(): string {
  const dbPath =
    process.env.DATABASE_PATH ?? path.join(process.cwd(), "cah-scheduler.db");
  return path.join(path.dirname(dbPath), "demo-reset-epoch.txt");
}

/** ISO timestamp of the last demo reset, or null before the first one. */
export function getDemoResetEpoch(): string | null {
  try {
    return fs.readFileSync(epochPath(), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * Wipes the demo instance back to a completely empty hospital. The demo no
 * longer ships furnished with a fake hospital — testers exercise the real
 * from-scratch onboarding flow themselves: they hit /setup, use "Download
 * sample data" (GET /api/import serves the bundled sample workbook when the
 * DB is empty), and import it. Reset just clears everything so the next
 * tester gets the same blank slate.
 * DEMO-ONLY: callers must gate on DEMO_MODE (the API route does).
 */
export async function resetDemoData(): Promise<{ staffCount: number }> {
  if (process.env.DEMO_MODE !== "true") {
    throw new Error(
      "resetDemoData is demo-only: refusing to run without DEMO_MODE=true",
    );
  }

  clearAllData();

  // Auth accounts: with no staff left, nurse logins skip gracefully
  // (skippedNoStaff: true) and only the manager account gets (re)created.
  provisionAuthUsers(db);

  // Stamp the reset epoch (see getDemoResetEpoch above).
  fs.writeFileSync(epochPath(), new Date().toISOString() + "\n");

  const staffCount = db.select().from(schema.staff).all().length;
  return { staffCount };
}
