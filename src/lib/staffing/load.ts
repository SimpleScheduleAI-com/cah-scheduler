import { db } from "@/db";
import { censusBand, unit } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  computeShiftNeed,
  type NeedBand,
  type NeedUnitFloor,
  type ShiftNeed,
} from "./need";

/**
 * Loads what the shared need calculation needs from the database, for the
 * server-side readers that work from raw shift rows (schedule page, dashboard,
 * analytics, audit). The rule engine builds the same inputs in buildContext.
 */

export interface StaffingInputs {
  /** active bands, every unit */
  bands: NeedBand[];
  /** unit floors by unit name, active units only */
  floors: Map<string, NeedUnitFloor>;
}

/** Statuses that do not count as working, shared by every reader. */
export const WORKING_STATUS_EXCLUDED = [
  "called_out",
  "cancelled",
  "swapped",
] as const;

export function isWorkingStatus(status: string): boolean {
  return !(WORKING_STATUS_EXCLUDED as readonly string[]).includes(status);
}

export function loadStaffingInputs(): StaffingInputs {
  const bands: NeedBand[] = db
    .select()
    .from(censusBand)
    .where(eq(censusBand.isActive, true))
    .all()
    .map((b) => ({
      id: b.id,
      unit: b.unit,
      color: b.color,
      minPatients: b.minPatients,
      maxPatients: b.maxPatients,
      requiredRNs: b.requiredRNs,
      requiredLPNs: b.requiredLPNs,
      requiredCNAs: b.requiredCNAs,
      requiredRNsNight: b.requiredRNsNight,
      requiredLPNsNight: b.requiredLPNsNight,
      requiredCNAsNight: b.requiredCNAsNight,
    }));

  const floors = new Map<string, NeedUnitFloor>();
  for (const u of db.select().from(unit).where(eq(unit.isActive, true)).all()) {
    floors.set(u.name, {
      minStaffDay: u.minStaffDay,
      minStaffNight: u.minStaffNight,
    });
  }

  return { bands, floors };
}

/** Need for a shift row joined to its definition. */
export function needForShiftRow(
  row: {
    shiftType: string;
    unit: string;
    requiredStaffCount: number | null;
    defRequiredStaffCount: number;
    acuityExtraStaff: number | null;
    censusBandId: string | null;
    acuityLevel: string | null;
    actualCensus: number | null;
    requiresChargeNurse: boolean | null;
    defRequiresChargeNurse: boolean;
  },
  inputs: StaffingInputs,
): ShiftNeed {
  return computeShiftNeed(
    {
      shiftType: row.shiftType,
      unit: row.unit,
      requiredStaffCount: row.requiredStaffCount ?? row.defRequiredStaffCount,
      acuityExtraStaff: row.acuityExtraStaff ?? 0,
      censusBandId: row.censusBandId,
      acuityLevel: row.acuityLevel,
      actualCensus: row.actualCensus,
      requiresChargeNurse:
        row.requiresChargeNurse ?? row.defRequiresChargeNurse,
    },
    inputs.bands,
    inputs.floors.get(row.unit) ?? null,
  );
}
