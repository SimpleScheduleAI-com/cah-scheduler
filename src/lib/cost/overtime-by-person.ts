/**
 * Overtime on Analytics: who works it, and the sentence over the chart. The
 * shifts and hours are the leader summary's own (staff marked overtime by
 * `workCounts`, hours beyond 40 in a week by the cost rule), agency said apart,
 * so both pages and the overtime premium speak of the same hours.
 */
import { payTypeOf } from "@/lib/cost/labor-cost";
import { workCounts } from "@/lib/staffing/schedule-work";

export interface OvertimeRow {
  staffId: string;
  firstName: string;
  lastName: string;
  employmentType: string;
  isOvertime: boolean;
  durationHours: number;
}

export interface OvertimePerson {
  staffId: string;
  firstName: string;
  lastName: string;
  hours: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const shiftsAndHours = (n: number, h: number) =>
  `${n} ${n === 1 ? "shift" : "shifts"}, ${h} h`;

/** `hoursByShift`: `LaborCost.overtimeHoursByShift`, keyed `staffId|date|start`. */
export function overtimeByPerson(
  rows: readonly OvertimeRow[],
  hoursByShift: ReadonlyMap<string, number>,
): { people: OvertimePerson[]; line: string | null } {
  const hours = new Map<string, number>();
  for (const [key, h] of hoursByShift) {
    const id = key.split("|")[0];
    hours.set(id, (hours.get(id) ?? 0) + h);
  }
  const byId = new Map(rows.map((r) => [r.staffId, r]));
  const people = [...hours]
    .flatMap(([id, h]) => {
      const r = byId.get(id);
      return r && h > 0
        ? [
            {
              staffId: id,
              firstName: r.firstName,
              lastName: r.lastName,
              hours: round2(h),
            },
          ]
        : [];
    })
    .sort((a, b) => b.hours - a.hours || a.lastName.localeCompare(b.lastName));
  if (people.length === 0) return { people, line: null };

  const { overtimeShifts } = workCounts(rows);
  const isAgency = (id: string) =>
    payTypeOf(byId.get(id)!.employmentType) === "agency";
  const sum = (agency: boolean) =>
    round2(
      people
        .filter((p) => isAgency(p.staffId) === agency)
        .reduce((h, p) => h + p.hours, 0),
    );
  const [staffHours, agencyHours] = [sum(false), sum(true)];
  const parts = [
    ...(staffHours > 0
      ? [`Staff: ${shiftsAndHours(overtimeShifts.staff, staffHours)}`]
      : []),
    ...(agencyHours > 0
      ? [`Agency: ${shiftsAndHours(overtimeShifts.agency, agencyHours)}`]
      : []),
  ];
  return { people, line: parts.join(" · ") };
}
