/**
 * Which schedule says what is worked: for one unit and one date at most one
 * schedule is "the record" (1.34.0), and only a shift in the record is real
 * work for anybody looking at a nurse from another schedule (1.34.1, founder,
 * 2026-12-23). The one definition; nothing else decides it. Pure, no database;
 * load-real-work.ts reads what it needs.
 *
 * A posted schedule wins over any draft, the one posted most recently over
 * the others. Without a posted one it is the newest draft that is not
 * archived and has somebody working in it. A schedule that was archived
 * without being posted is never the record, and neither is the schedule being
 * built.
 */
import { formatDateAs } from "@/lib/date/display";
import { addDays } from "@/lib/date/week";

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
  /** Somebody works in it. A draft nobody works in is never the record (1.34.1). */
  hasWork: boolean;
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

/** Settles two schedules equal on dates: by name, and by id only when the names are equal too. */
const byName = (a: HistorySchedule, b: HistorySchedule): number =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The one with the greatest time; equal times are settled by name (byName), so the answer never changes. */
function newest(
  schedules: readonly HistorySchedule[],
  timeOf: (s: HistorySchedule) => string,
): HistorySchedule | null {
  let best: HistorySchedule | null = null;
  for (const s of schedules) {
    if (
      best === null ||
      timeOf(s) > timeOf(best) ||
      (timeOf(s) === timeOf(best) && byName(s, best) > 0)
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
      covering.filter((s) => s.status === "draft" && s.hasWork),
      (s) => s.createdAt,
    )
  );
}

/** The schedule somebody works on: the one being built, or the one of the shift being filled. */
export type WorkingOn = Pick<
  HistorySchedule,
  "id" | "unit" | "startDate" | "endDate"
>;

/** Which shifts are real work, seen from the schedule being worked on. */
export interface RealWork {
  counts(row: { scheduleId: string; date: string }): boolean;
  /** The schedules whose shifts on `date` are real work. */
  schedulesOn(date: string): string[];
}

/**
 * The schedule being worked on always counts its own shifts, and it stands
 * for its unit on its own dates, whatever other schedule covers them. On every
 * other unit and date only the record counts (`recordScheduleFor`). So
 * another unit's real schedule counts in full, and an archived draft, or one a
 * newer draft or a posted schedule replaced, never does.
 */
export function realWorkSeenFrom(
  schedules: readonly HistorySchedule[],
  workingOn?: WorkingOn,
): RealWork {
  const byId = new Map(schedules.map((s) => [s.id, s]));
  const known = new Map<string, string | null>();
  const realOn = (unit: string, date: string): string | null => {
    if (
      workingOn?.unit === unit &&
      workingOn.startDate <= date &&
      date <= workingOn.endDate
    )
      return workingOn.id;
    const key = `${date} ${unit}`;
    let id = known.get(key);
    if (id === undefined) {
      id = recordScheduleFor(schedules, unit, date, workingOn?.id)?.id ?? null;
      known.set(key, id);
    }
    return id;
  };
  const counts = (row: { scheduleId: string; date: string }) => {
    if (row.scheduleId === workingOn?.id) return true;
    const s = byId.get(row.scheduleId);
    return !!s && realOn(s.unit, row.date) === s.id;
  };
  return {
    counts,
    schedulesOn: (date) =>
      schedules
        .filter((s) => counts({ scheduleId: s.id, date }))
        .map((s) => s.id),
  };
}

/** Dates of a schedule on which it is not the record, and why. */
export interface NotCounted {
  from: string;
  to: string;
  why: "archived" | "empty" | "published" | "newer draft";
}

/** Where a schedule is not the record, in date order; empty when it is on all its dates. */
export function datesNotCounted(
  schedules: readonly HistorySchedule[],
  s: HistorySchedule,
): NotCounted[] {
  const whole = { from: s.startDate, to: s.endDate };
  if (!isPosted(s) && s.status === "archived")
    return [{ ...whole, why: "archived" }];
  if (!isPosted(s) && !s.hasWork) return [{ ...whole, why: "empty" }];
  const out: NotCounted[] = [];
  for (let date = s.startDate; date <= s.endDate; date = addDays(date, 1)) {
    const record = recordScheduleFor(schedules, s.unit, date);
    if (!record || record.id === s.id) continue;
    const why = isPosted(record) ? "published" : "newer draft";
    const last = out[out.length - 1];
    if (last?.why === why && addDays(last.to, 1) === date) last.to = date;
    else out.push({ from: date, to: date, why });
  }
  return out;
}

/**
 * The drafts dated from `from` to the day before `target` starts that count on
 * none of those dates, for the end of the "Looked back at" line: a manager who
 * expects one to count sees why it does not. Archived ones are left out.
 */
export function draftsPassedOver(
  schedules: readonly HistorySchedule[],
  target: { id: string; startDate: string },
  from: string,
): string | null {
  const last = addDays(target.startDate, -1);
  const named = schedules
    .filter(
      (s) =>
        s.id !== target.id &&
        s.status === "draft" &&
        !isPosted(s) &&
        s.startDate <= last &&
        s.endDate >= from,
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || byName(a, b))
    .flatMap((s) => {
      for (
        let date = s.startDate > from ? s.startDate : from;
        date <= last && date <= s.endDate;
        date = addDays(date, 1)
      )
        if (recordScheduleFor(schedules, s.unit, date, target.id)?.id === s.id)
          return [];
      const why = s.hasWork ? "replaced" : "nobody is scheduled in it";
      return [`${s.name}, ${s.unit} (${why})`];
    });
  return named.length === 0 ? null : `Not counted: ${named.join("; ")}`;
}

/** Where and why a schedule does not count, or null when it counts on all its dates. */
export function notCountedReason(
  schedules: readonly HistorySchedule[],
  s: HistorySchedule,
): string | null {
  const spans = datesNotCounted(schedules, s);
  if (spans.length === 0) return null;
  const day = (date: string) => formatDateAs(date, "MMM d");
  const parts = spans.map(({ from, to, why }) => {
    if (why === "archived") return "archived without being published";
    if (why === "empty") return "nobody is scheduled in it yet";
    const by = why === "published" ? "a published schedule" : "a newer draft";
    if (from === s.startDate && to === s.endDate)
      return `${by} covers these dates`;
    return `${by} covers ${from === to ? day(from) : `${day(from)} to ${day(to)}`}`;
  });
  return parts.join("; ");
}

/** The line the schedule list and the schedule's page show, or null. */
export function notCountedLine(
  schedules: readonly HistorySchedule[],
  s: HistorySchedule,
): string | null {
  const why = notCountedReason(schedules, s);
  return why && `Not counted for cover or history: ${why}.`;
}
