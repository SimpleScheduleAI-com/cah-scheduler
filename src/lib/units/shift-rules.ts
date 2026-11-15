export type ShiftType = "day" | "night" | "evening" | "on_call";

/** Staff count the default shifts use ("Day Shift" and "Night Shift"). */
export const DEFAULT_DAY_STAFF_COUNT = 4;
export const DEFAULT_NIGHT_STAFF_COUNT = 3;

/** requiredStaffCount for a new shift row (the staffing grid decides staffing). */
export function defaultRequiredStaffCount(shiftType: ShiftType): number {
  return shiftType === "day"
    ? DEFAULT_DAY_STAFF_COUNT
    : DEFAULT_NIGHT_STAFF_COUNT;
}

/** On-call shifts do not count toward regular staffing by default. */
export function defaultCountsTowardStaffing(shiftType: ShiftType): boolean {
  return shiftType !== "on_call";
}

/**
 * True when `shiftId` is the only active shift in `unitShifts` (the unit's
 * shifts). The Units page does not let that one be deactivated or deleted.
 */
export function isLastActiveShift(
  shiftId: string,
  unitShifts: readonly { id: string; isActive: boolean }[],
): boolean {
  const active = unitShifts.filter((s) => s.isActive);
  return active.length === 1 && active[0].id === shiftId;
}

/** Shown when a unit already has an active shift of the type being added or turned on. */
export const ONE_SHIFT_PER_TYPE_NOTE =
  "A unit has one day shift and one night shift. To change times, turn a shift off and add a new one.";

/**
 * The types a unit may still have a shift added for: "day" and/or "night",
 * each only when the unit has no ACTIVE shift of that type (the schedule grid
 * shows one day shift and one night shift per date). `exceptId` leaves one
 * shift out, for editing it.
 */
export function addableShiftTypes(
  unitShifts: readonly {
    id: string;
    shiftType: ShiftType;
    isActive: boolean;
  }[],
  exceptId?: string,
): ("day" | "night")[] {
  const taken = new Set(
    unitShifts
      .filter((s) => s.isActive && s.id !== exceptId)
      .map((s) => s.shiftType),
  );
  return (["day", "night"] as const).filter((t) => !taken.has(t));
}
