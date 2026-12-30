/**
 * What an option card says of per-diem nurses (`perDiemLine`, and the list in
 * "More detail"): the shifts they work in the option, each nurse's own and the
 * days that nurse offered (as on file today), and the hours its regular nurses are short
 * of contract. Worked out from the stored rows when the page is opened, never
 * stored, and read by no score, order or pick. The hours are those of the
 * schedule page's list (`hoursAgainstContract`), so the two agree once the
 * option is applied.
 */
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import { isHomeStaff, periodInfo } from "@/lib/engine/scheduler/contract";
import { hoursAgainstContract } from "@/lib/staffing/hours-against-contract";

export interface PerDiemUse {
  /** Shifts per-diem nurses work. */
  shifts: number;
  /** Hours short of contract, added up over the regular nurses who are; hours past contract of others are not taken off. */
  hoursUnderContract: number;
  /**
   * The unit's per-diem nurses, and any of another unit with a shift here, by
   * name: the shifts add up to `shifts`. `daysOffered`: dates from the
   * schedule's first shift to its last.
   */
  nurses: { name: string; shifts: number; daysOffered: number }[];
}

export function perDiemUse(
  rows: readonly { shiftId: string; staffId: string }[],
  context: SchedulerContext,
): PerDiemUse {
  const worked = new Map<string, number>();
  for (const r of rows)
    if (context.shiftMap.has(r.shiftId))
      worked.set(r.staffId, (worked.get(r.staffId) ?? 0) + 1);
  const { start, end } = periodInfo(context);
  const nurses = [...context.staffMap.values()]
    .filter(
      (s) =>
        s.employmentType === "per_diem" &&
        (worked.has(s.id) || isHomeStaff(s, context)),
    )
    .map((s) => ({
      name: `${s.firstName} ${s.lastName}`,
      shifts: worked.get(s.id) ?? 0,
      daysOffered: (
        context.prnAvailability.find((a) => a.staffId === s.id)
          ?.availableDates ?? []
      ).filter((d) => d >= start && d <= end).length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    nurses,
    shifts: nurses.reduce((sum, n) => sum + n.shifts, 0),
    hoursUnderContract: hoursAgainstContract(
      context,
      // A stored option holds working rows only.
      rows.map(({ shiftId, staffId }) => ({
        shiftId,
        staffId,
        status: "assigned",
      })),
    ).reduce((sum, r) => sum + Math.max(0, -r.difference), 0),
  };
}
