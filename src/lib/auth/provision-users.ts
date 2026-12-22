// Relative imports (not "@/...") so the standalone db:seed:users tsx script can
// resolve this module too — tsx doesn't apply the Next path alias.
import { and, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "../../db/schema";
import { DEMO_NURSES, managerSeed } from "./demo-accounts";
import { hashPassword } from "./password";

/** Per-demo-nurse provisioning outcome. */
export interface DemoNurseResult {
  email: string;
  /** A new login row was inserted this run. */
  created: boolean;
  /** No matching staff row in the roster, so no login was provisioned. */
  skippedNoStaff: boolean;
}

/**
 * Idempotent auth-account provisioning, shared by the standalone
 * `db:seed:users` script and the Excel import route.
 *
 * Why the import route needs this: `user.staffId` cascades on staff deletion,
 * and a full-replace import wipes the staff table — which silently deleted the
 * demo nurse's login every time the founder re-imported (the manager account
 * survives because its staffId is null). Re-provisioning after import restores
 * the demo nurses whenever a matching staff member exists in the new roster.
 */
export function provisionAuthUsers(db: BetterSQLite3Database<typeof schema>): {
  managerCreated: boolean;
  nurses: DemoNurseResult[];
} {
  const manager = managerSeed(process.env);

  const managerResult = db
    .insert(schema.user)
    .values({
      id: crypto.randomUUID(),
      email: manager.email,
      role: "manager",
      staffId: null,
      passwordHash: hashPassword(manager.password),
    })
    .onConflictDoNothing({ target: schema.user.email })
    .run();

  const nurses: DemoNurseResult[] = DEMO_NURSES.map((demo) => {
    const staffRow = db
      .select({ id: schema.staff.id })
      .from(schema.staff)
      .where(
        and(
          eq(schema.staff.firstName, demo.firstName),
          eq(schema.staff.lastName, demo.lastName),
        ),
      )
      .get();

    if (!staffRow) {
      return { email: demo.email, created: false, skippedNoStaff: true };
    }

    const nurseResult = db
      .insert(schema.user)
      .values({
        id: crypto.randomUUID(),
        email: demo.email,
        role: "nurse",
        staffId: staffRow.id,
        passwordHash: hashPassword(demo.password),
      })
      .onConflictDoNothing({ target: schema.user.email })
      .run();

    return {
      email: demo.email,
      created: nurseResult.changes > 0,
      skippedNoStaff: false,
    };
  });

  return {
    managerCreated: managerResult.changes > 0,
    nurses,
  };
}
