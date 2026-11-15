import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  DEFAULT_DAY_STAFF_COUNT,
  DEFAULT_NIGHT_STAFF_COUNT,
} from "@/lib/units/shift-rules";

/**
 * Creates what the unit lacks: the two default shifts when it has no shift
 * definition at all, and the default grid when it has no census band at all.
 * Never changes existing rows. Returns what it created.
 *
 * Synchronous and uses the shared `db` handle, so it runs inside the caller's
 * transaction when given one (better-sqlite3 transactions are synchronous).
 */
export function ensureUnitDefaults(unitName: string): {
  shiftsCreated: number;
  bandsCreated: number;
} {
  let shiftsCreated = 0;
  let bandsCreated = 0;

  const hasShift = db
    .select()
    .from(schema.shiftDefinition)
    .where(eq(schema.shiftDefinition.unit, unitName))
    .get();
  if (!hasShift) {
    for (const def of defaultShiftDefinitions(unitName)) {
      db.insert(schema.shiftDefinition).values(def).run();
      shiftsCreated++;
    }
  }

  const hasBand = db
    .select()
    .from(schema.censusBand)
    .where(eq(schema.censusBand.unit, unitName))
    .get();
  if (!hasBand) {
    for (const band of defaultCensusBands(unitName)) {
      db.insert(schema.censusBand).values(band).run();
      bandsCreated++;
    }
  }

  return { shiftsCreated, bandsCreated };
}

/** ensureUnitDefaults for every unit in the unit table, in one transaction. */
export function ensureAllUnitDefaults(): {
  units: number;
  shiftsCreated: number;
  bandsCreated: number;
} {
  return db.transaction(() => {
    const units = db.select().from(schema.unit).all();
    let shiftsCreated = 0;
    let bandsCreated = 0;
    for (const u of units) {
      const made = ensureUnitDefaults(u.name);
      shiftsCreated += made.shiftsCreated;
      bandsCreated += made.bandsCreated;
    }
    return { units: units.length, shiftsCreated, bandsCreated };
  });
}

function defaultShiftDefinitions(unit: string) {
  return [
    {
      name: "Day Shift",
      shiftType: "day" as const,
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit,
      requiredStaffCount: DEFAULT_DAY_STAFF_COUNT,
      requiresChargeNurse: true,
      countsTowardStaffing: true,
    },
    {
      name: "Night Shift",
      shiftType: "night" as const,
      startTime: "19:00",
      endTime: "07:00",
      durationHours: 12,
      unit,
      requiredStaffCount: DEFAULT_NIGHT_STAFF_COUNT,
      requiresChargeNurse: true,
      countsTowardStaffing: true,
    },
  ];
}

function defaultCensusBands(unit: string) {
  return [
    {
      name: "Low Census",
      color: "blue" as const,
      unit,
      minPatients: 1,
      maxPatients: 4,
      requiredRNs: 2,
      requiredLPNs: 0,
      requiredCNAs: 0,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    },
    {
      name: "Normal Census",
      color: "green" as const,
      unit,
      minPatients: 5,
      maxPatients: 8,
      requiredRNs: 4,
      requiredLPNs: 0,
      requiredCNAs: 0,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    },
    {
      name: "High Census",
      color: "yellow" as const,
      unit,
      minPatients: 9,
      maxPatients: 10,
      requiredRNs: 5,
      requiredLPNs: 0,
      requiredCNAs: 0,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    },
    {
      name: "Critical Census",
      color: "red" as const,
      unit,
      minPatients: 11,
      maxPatients: 12,
      requiredRNs: 6,
      requiredLPNs: 0,
      requiredCNAs: 0,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    },
  ];
}
