/**
 * What the place check reads (src/lib/coverage/place-data.ts), built in memory
 * for the candidate-list tests that run without a database. The check itself is
 * the real one; only its loader is replaced.
 */
import type { PlaceData, PlaceRow } from "@/lib/coverage/place-data";
import { addDays, weekBounds } from "@/lib/date/week";
import type { RealWork } from "@/lib/history/record-schedules";

type Row = Record<string, unknown>;

/** For tests with one schedule: its shifts are real work on every date. */
export const onlySchedule = (id: string): RealWork => ({
  counts: (r) => r.scheduleId === id,
  schedulesOn: () => [id],
});

export function placeData(input: {
  shift: Row;
  candidates: Row[];
  /** The nurse who left the place; omitted for a plain unfilled shift. */
  original?: { id: string; role: string; level: number; charge: boolean };
  /** Hours already scheduled in the shift's week, by staff id. */
  hours?: Record<string, number>;
  prn?: Record<string, string[]>;
  extraRows?: Partial<PlaceRow>[];
}): PlaceData {
  const shift = input.shift as unknown as PlaceData["shift"];
  const row = (over: Partial<PlaceRow>): PlaceRow => ({
    staffId: "",
    shiftId: "elsewhere",
    status: "assigned",
    isChargeNurse: false,
    assignmentSource: "manual",
    date: shift.date,
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    shiftType: "day",
    unit: "ICU",
    ...over,
  });
  // The hours sit on a day of the same week at least two days from the shift,
  // so they are neither the same day nor the day before.
  const { weekStart, weekEnd } = weekBounds(shift.date);
  const away = addDays(shift.date, 2) <= weekEnd ? weekEnd : weekStart;

  const rows = Object.entries(input.hours ?? {})
    .filter(([, h]) => h > 0)
    .map(([staffId, durationHours]) =>
      row({ staffId, durationHours, date: away }),
    );
  const staff: Row[] = input.candidates.map((c) => ({ isActive: true, ...c }));
  if (input.original) {
    const { id, role, level, charge } = input.original;
    staff.push({
      id,
      role,
      icuCompetencyLevel: level,
      employmentType: "full_time",
      homeUnit: shift.unit,
      isActive: true,
    });
    rows.push(
      row({
        staffId: id,
        shiftId: shift.id,
        status: "called_out",
        isChargeNurse: charge,
      }),
    );
  }
  return {
    shift,
    staff: staff as unknown as PlaceData["staff"],
    rows: [...rows, ...(input.extraRows ?? []).map(row)],
    realWork: { counts: () => true, schedulesOn: () => [] },
    leaves: [],
    prnDatesByStaff: new Map(
      Object.entries(input.prn ?? {}).map(([id, d]) => [id, new Set(d)]),
    ),
    unitNames: ["ICU"],
    unitConfig: null,
    hospitalMaxConsecutiveDays: undefined,
  };
}
