/**
 * Which earlier schedule says what was worked (1.34.0): for one unit and one
 * date at most one schedule is "the record". The one definition; nothing else
 * decides it. Pure, no database.
 *
 * A posted schedule wins over any draft, the one posted most recently over
 * the others. Without a posted one it is the newest draft that is not
 * archived. A schedule that was archived without being posted is never the
 * record, and neither is the schedule being built.
 */
export type HistoryStatus = "draft" | "published" | "archived";

export interface HistorySchedule {
  id: string;
  name: string;
  unit: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status: HistoryStatus;
  /** Set when it was posted; cleared when it was withdrawn (PUT /api/schedules/[id]). */
  publishedAt: string | null;
  createdAt: string;
}

/** Posted now, or archived after it was posted. */
export function isPosted(
  s: Pick<HistorySchedule, "status" | "publishedAt">,
): boolean {
  return (
    s.status === "published" ||
    (s.status === "archived" && s.publishedAt !== null)
  );
}

/** The one with the greatest time; equal times are settled by id, so the answer never changes. */
function newest(
  schedules: readonly HistorySchedule[],
  timeOf: (s: HistorySchedule) => string,
): HistorySchedule | null {
  let best: HistorySchedule | null = null;
  for (const s of schedules) {
    if (
      best === null ||
      timeOf(s) > timeOf(best) ||
      (timeOf(s) === timeOf(best) && s.id > best.id)
    )
      best = s;
  }
  return best;
}

/** The schedule that is the record for `unit` on `date`, or null. `excludeId` is never returned. */
export function recordScheduleFor(
  schedules: readonly HistorySchedule[],
  unit: string,
  date: string,
  excludeId?: string,
): HistorySchedule | null {
  const covering = schedules.filter(
    (s) =>
      s.unit === unit &&
      s.id !== excludeId &&
      s.startDate <= date &&
      date <= s.endDate,
  );
  return (
    newest(covering.filter(isPosted), (s) => s.publishedAt ?? "") ??
    newest(
      covering.filter((s) => s.status === "draft"),
      (s) => s.createdAt,
    )
  );
}
