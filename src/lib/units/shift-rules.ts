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
