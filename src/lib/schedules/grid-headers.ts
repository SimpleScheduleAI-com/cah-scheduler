/**
 * Column headers for the schedule grid: the times come from the schedule's own
 * day and night shifts, falling back to the standard 07:00-19:00 and
 * 19:00-07:00 text when a schedule has no such shift (or none with times).
 */
export function gridHeaders(
  shifts: readonly {
    shiftType: string;
    startTime?: string;
    endTime?: string;
  }[],
): { day: string; night: string } {
  const label = (type: "day" | "night", name: string, fallback: string) => {
    const s = shifts.find(
      (x) => x.shiftType === type && x.startTime && x.endTime,
    );
    return s
      ? `${name} (${s.startTime}-${s.endTime})`
      : `${name} (${fallback})`;
  };
  return {
    day: label("day", "Day Shift", "07:00-19:00"),
    night: label("night", "Night Shift", "19:00-07:00"),
  };
}
