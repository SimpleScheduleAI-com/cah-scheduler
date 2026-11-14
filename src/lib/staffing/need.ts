import type { ShiftInfo } from "@/lib/engine/rules/types";

/**
 * The one calculation of "how many staff does this shift need, by role".
 *
 * Pure: bands and the unit floor are passed in, nothing is read from the db.
 * Every screen and engine that needs a shift's headcount goes through here.
 */

export interface ShiftNeed {
  rn: number;
  lvn: number;
  cna: number;
  /** Places any role may fill: untyped headcount, or the unit-floor top-up. */
  anyRole: number;
  /** rn + lvn + cna + anyRole */
  total: number;
  chargeRequired: boolean;
  /** true when the numbers came from a staffing band */
  typed: boolean;
}

export interface NeedShiftInput {
  shiftType: string; // "day" | "night" | "evening" | "on_call"
  unit: string;
  requiredStaffCount: number; // raw: shift value, else shift definition value
  acuityExtraStaff: number;
  censusBandId: string | null;
  acuityLevel: string | null; // tier colour
  actualCensus: number | null;
  requiresChargeNurse: boolean;
}

export interface NeedBand {
  id: string;
  unit?: string; // absent = matches any unit (legacy callers and tests)
  color?: string;
  minPatients: number;
  maxPatients: number;
  requiredRNs: number;
  requiredLPNs: number;
  requiredCNAs: number;
  requiredRNsNight?: number | null;
  requiredLPNsNight?: number | null;
  requiredCNAsNight?: number | null;
}

export interface NeedUnitFloor {
  minStaffDay: number;
  minStaffNight: number;
}

function pickBand(
  shift: NeedShiftInput,
  bands: readonly NeedBand[],
): NeedBand | null {
  const candidates = bands.filter(
    (b) => b.unit === undefined || b.unit === shift.unit,
  );
  if (shift.censusBandId !== null) {
    const byId = candidates.find((b) => b.id === shift.censusBandId);
    if (byId) return byId;
  }
  if (shift.acuityLevel !== null) {
    const byColor = candidates.find((b) => b.color === shift.acuityLevel);
    if (byColor) return byColor;
  }
  if (shift.actualCensus !== null) {
    const census = shift.actualCensus;
    const byCensus = candidates.find(
      (b) => census >= b.minPatients && census <= b.maxPatients,
    );
    if (byCensus) return byCensus;
  }
  return null;
}

export function computeShiftNeed(
  shift: NeedShiftInput,
  bands: readonly NeedBand[],
  floor: NeedUnitFloor | null,
): ShiftNeed {
  const chargeRequired = shift.requiresChargeNurse;

  // On-call is untyped headcount: never banded, never floored.
  if (shift.shiftType === "on_call") {
    return {
      rn: 0,
      lvn: 0,
      cna: 0,
      anyRole: shift.requiredStaffCount,
      total: shift.requiredStaffCount,
      chargeRequired,
      typed: false,
    };
  }

  const band = pickBand(shift, bands);
  let rn: number;
  let lvn: number;
  let cna: number;
  let anyRole: number;
  let typed: boolean;

  if (band) {
    const night = shift.shiftType === "night";
    rn = night ? (band.requiredRNsNight ?? band.requiredRNs) : band.requiredRNs;
    lvn = night
      ? (band.requiredLPNsNight ?? band.requiredLPNs)
      : band.requiredLPNs;
    cna = night
      ? (band.requiredCNAsNight ?? band.requiredCNAs)
      : band.requiredCNAs;
    anyRole = 0;
    typed = true;
  } else {
    rn = shift.acuityExtraStaff;
    lvn = 0;
    cna = 0;
    anyRole = shift.requiredStaffCount;
    typed = false;
  }

  if (floor !== null) {
    const min =
      shift.shiftType === "day" ? floor.minStaffDay : floor.minStaffNight;
    const total = rn + lvn + cna + anyRole;
    if (total < min) anyRole += min - total;
  }

  return {
    rn,
    lvn,
    cna,
    anyRole,
    total: rn + lvn + cna + anyRole,
    chargeRequired,
    typed,
  };
}

/**
 * The need for a shift as the rest of the app should read it: the need
 * buildContext attached, else computed from the shift's own fields.
 */
export function shiftNeed(
  shift: ShiftInfo,
  context: {
    censusBands?: readonly NeedBand[];
    unitConfig: NeedUnitFloor | null;
  },
): ShiftNeed {
  if (shift.need) return shift.need;
  return computeShiftNeed(
    {
      shiftType: shift.shiftType,
      unit: shift.unit,
      requiredStaffCount: shift.requiredStaffCount,
      acuityExtraStaff: shift.acuityExtraStaff,
      censusBandId: shift.censusBandId ?? null,
      acuityLevel: shift.acuityLevel ?? null,
      actualCensus: shift.actualCensus ?? null,
      requiresChargeNurse: shift.requiresChargeNurse,
    },
    context.censusBands ?? [],
    context.unitConfig,
  );
}
