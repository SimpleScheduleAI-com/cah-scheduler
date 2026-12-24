import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import { matchUnitName } from "@/lib/units/names";
import { closeUnfinishedJobs } from "@/lib/schedules/generation-status";
import {
  DEFAULT_DAY_STAFF_COUNT,
  DEFAULT_NIGHT_STAFF_COUNT,
} from "@/lib/units/shift-rules";

/**
 * The Unit Qualification rule row: written with the other defaults at import
 * and inserted at start-up when missing. Matched to its evaluator by
 * `parameters.evaluator`, like every rule row.
 */
export const UNIT_QUALIFICATION_RULE = {
  name: "Unit Qualification",
  ruleType: "hard" as const,
  category: "staffing" as const,
  description:
    "A nurse works only in their home unit or a unit they are cross-trained for. Always active.",
  parameters: { evaluator: "unit-qualification" },
  weight: 1.0,
};

/**
 * Inserts the Unit Qualification rule row when no rule row names that
 * evaluator. Returns how many rows it added (0 or 1).
 */
export function ensureUnitQualificationRule(): number {
  return db.transaction(
    () => {
      const present = db
        .select()
        .from(schema.rule)
        .all()
        .some(
          (r) =>
            (r.parameters as { evaluator?: string } | null)?.evaluator ===
            UNIT_QUALIFICATION_RULE.parameters.evaluator,
        );
      if (present) return 0;
      db.insert(schema.rule).values(UNIT_QUALIFICATION_RULE).run();
      return 1;
    },
    { behavior: "immediate" },
  );
}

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
  return db.transaction(
    () => {
      const units = db.select().from(schema.unit).all();
      let shiftsCreated = 0;
      let bandsCreated = 0;
      for (const u of units) {
        const made = ensureUnitDefaults(u.name);
        shiftsCreated += made.shiftsCreated;
        bandsCreated += made.bandsCreated;
      }
      return { units: units.length, shiftsCreated, bandsCreated };
    },
    { behavior: "immediate" },
  );
}

/**
 * One-time tidy-up: a staff row whose home unit or cross-trained entry matches
 * a stored unit ignoring case and surrounding spaces, but is not stored exactly
 * as the unit's name, is rewritten to the stored name. A value that equals a
 * stored name exactly is left alone (units "ICU" and "icu" can both exist).
 * Values that match no unit are left alone. Returns how many staff rows it changed.
 */
export function normaliseStaffUnits(): number {
  const changed = db.transaction(
    () => {
      const unitNames = db
        .select({ name: schema.unit.name })
        .from(schema.unit)
        .all()
        .map((u) => u.name);
      let rows = 0;
      for (const member of db.select().from(schema.staff).all()) {
        const home = member.homeUnit
          ? (matchUnitName(member.homeUnit, unitNames) ?? member.homeUnit)
          : member.homeUnit;
        const cross: string[] = [];
        for (const entry of member.crossTrainedUnits ?? []) {
          const fixed = matchUnitName(entry, unitNames) ?? entry;
          if (!cross.includes(fixed)) cross.push(fixed);
        }
        const homeChanged = home !== member.homeUnit;
        const crossChanged =
          JSON.stringify(cross) !==
          JSON.stringify(member.crossTrainedUnits ?? []);
        if (!homeChanged && !crossChanged) continue;
        db.update(schema.staff)
          .set({
            ...(homeChanged ? { homeUnit: home } : {}),
            ...(crossChanged ? { crossTrainedUnits: cross } : {}),
          })
          .where(eq(schema.staff.id, member.id))
          .run();
        rows++;
      }
      return rows;
    },
    { behavior: "immediate" },
  );
  if (changed > 0) {
    console.log(`[startup] staff unit names tidied: ${changed} rows`);
  }
  return changed;
}

/**
 * What `register()` runs at start-up: every generation job left pending or
 * running by the last run of the server is closed (no job can be alive at
 * boot), every unit gets its defaults, staff unit names are tidied, the Unit
 * Qualification rule row is added when missing, and one line says what
 * happened. Closing the jobs never stops the rest: if it fails it is logged and
 * counted as 0. Throws on any other failure; the caller decides what to do
 * about that.
 */
export function runStartupUnitChecks(): {
  units: number;
  shiftsCreated: number;
  bandsCreated: number;
  staffTidied: number;
  rulesAdded: number;
  jobsClosed: number;
} {
  let jobsClosed = 0;
  try {
    jobsClosed = closeUnfinishedJobs();
  } catch (err) {
    console.error("[startup] could not close unfinished generation jobs:", err);
  }
  const made = ensureAllUnitDefaults();
  const staffTidied = normaliseStaffUnits();
  const rulesAdded = ensureUnitQualificationRule();
  console.log(
    `[startup] units checked: ${made.units} units, ${made.shiftsCreated} shifts and ${made.bandsCreated} census bands created, ${staffTidied} staff unit names tidied, ${rulesAdded} rule rows added, ${jobsClosed} unfinished generation jobs closed`,
  );
  return { ...made, staffTidied, rulesAdded, jobsClosed };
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
