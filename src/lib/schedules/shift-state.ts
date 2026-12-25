import type { Coverage } from "@/lib/staffing/coverage";

/** How a shift stands, the most serious first; `GRID_BORDER` has a colour for each. */
export type ShiftState =
  | "ruleBroken"
  | "fairnessFlag"
  | "extraStaff"
  | "fullyStaffed"
  | "shortOrNoCharge"
  | "empty";

/**
 * The one state a shift is shown in, in the "By day" boxes and in the cover rows
 * of "By nurse". A payload without coverage reads as "not short, nobody extra".
 */
export function shiftState(shift: {
  ruleBroken: boolean;
  fairnessFlag: boolean;
  coverage?: Pick<Coverage, "shortTotal" | "surplus">;
  requiresChargeNurse: boolean;
  hasCharge: boolean;
  /** How many work it. */
  working: number;
}): ShiftState {
  const isShort = (shift.coverage?.shortTotal ?? 0) > 0;
  if (shift.ruleBroken) return "ruleBroken";
  if (shift.fairnessFlag) return "fairnessFlag";
  if (!isShort && (shift.coverage?.surplus ?? 0) > 0) return "extraStaff";
  if (!isShort && (!shift.requiresChargeNurse || shift.hasCharge))
    return "fullyStaffed";
  return shift.working > 0 ? "shortOrNoCharge" : "empty";
}
