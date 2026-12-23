/**
 * How another shift of the same person relates to a shift being considered
 * (overlap, rest before, rest after), and the wording that names a shift in
 * another schedule, for every reason and rule message (1.34.1). Pure: no
 * database access, so the generator's eligibility reasons can use it.
 */
import { formatDateAs } from "@/lib/date/display";
import { addDays } from "@/lib/date/week";
import { toDateTime, shiftEndDateTime } from "@/lib/engine/scheduler/state";

interface ShiftTimes {
  date: string;
  startTime: string;
  durationHours: number;
}

interface RowTimes {
  date: string;
  startTime: string;
  durationHours: number;
}

export type ConflictKind = "overlap" | "restBefore" | "restAfter";

/**
 * How one other shift relates to the shift being considered: it overlaps it,
 * ends less than 10 hours before it starts, or starts less than 10 hours after
 * it ends. Null when it does neither. Same arithmetic as the generator's gate.
 */
export function conflictBetween(
  target: ShiftTimes,
  other: RowTimes,
): { kind: ConflictKind; gapHours: number } | null {
  const newStart = toDateTime(target.date, target.startTime);
  const newEnd = shiftEndDateTime(
    target.date,
    target.startTime,
    target.durationHours,
  );
  const otherStart = toDateTime(other.date, other.startTime);
  const otherEnd = shiftEndDateTime(
    other.date,
    other.startTime,
    other.durationHours,
  );
  if (otherStart < newEnd && newStart < otherEnd)
    return { kind: "overlap", gapHours: 0 };
  const hour = 1000 * 60 * 60;
  if (otherEnd <= newStart) {
    const gap = (newStart.getTime() - otherEnd.getTime()) / hour;
    if (gap < 10) return { kind: "restBefore", gapHours: gap };
  }
  if (otherStart >= newEnd) {
    const gap = (otherStart.getTime() - newEnd.getTime()) / hour;
    if (gap < 10) return { kind: "restAfter", gapHours: gap };
  }
  return null;
}

/** The kinds of conflict a list of other shifts has with the target shift. */
export function conflictKinds(
  target: ShiftTimes,
  others: readonly RowTimes[],
): Set<ConflictKind> {
  const kinds = new Set<ConflictKind>();
  for (const o of others) {
    const c = conflictBetween(target, o);
    if (c) kinds.add(c.kind);
  }
  return kinds;
}

/** An outside row as the generator holds it (a draft) or the loader returns it. */
export interface OutsideShiftRow extends RowTimes {
  unit: string;
  shiftType: string;
  shiftName?: string;
  scheduleName?: string;
}

/** A shift in another schedule, named: `ICU Night Shift on Mon, Jan 4, in "ICU Jan"`. */
export function otherShiftLabel(
  r: Pick<
    OutsideShiftRow,
    "unit" | "shiftType" | "shiftName" | "scheduleName" | "date"
  >,
): string {
  const where = r.scheduleName ? `, in "${r.scheduleName}"` : "";
  return `${r.unit} ${r.shiftName ?? r.shiftType} on ${formatDateAs(r.date, "EEE, MMM d")}${where}`;
}

const listed = (items: string[]) =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join("; ")} and ${items[items.length - 1]}`;

/** Several of them, in date order, each once. */
export function otherShiftLabels(rows: readonly OutsideShiftRow[]): string {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  return listed([...new Set(sorted.map(otherShiftLabel))]);
}

/** `in "ICU Jan" and "Med-Surg Jan"`, for a count of days or hours held elsewhere. */
export function inSchedulesNamed(names: Iterable<string | undefined>): string {
  const known = [...new Set(names)].filter((n): n is string => !!n).sort();
  return known.length === 0
    ? "in other schedules"
    : `in ${listed(known.map((n) => `"${n}"`))}`;
}

/** Of the rows she holds, those of other schedules in the run of days that `date` joins. */
export function othersInRun<T extends RowTimes>(
  date: string,
  held: readonly T[],
  isOther: (r: T) => boolean,
): T[] {
  const worked = new Set(held.map((r) => r.date));
  let from = date;
  while (worked.has(addDays(from, -1))) from = addDays(from, -1);
  let to = date;
  while (worked.has(addDays(to, 1))) to = addDays(to, 1);
  return held.filter((r) => isOther(r) && from <= r.date && r.date <= to);
}

/** Of the rows she holds, those of other schedules in the fullest 7 days that hold `date`. */
export function othersInFullestWeek<T extends RowTimes>(
  date: string,
  held: readonly T[],
  isOther: (r: T) => boolean,
): T[] {
  let best: T[] = [];
  let most = -1;
  for (let back = 6; back >= 0; back--) {
    const from = addDays(date, -back);
    const to = addDays(from, 6);
    const inside = held.filter((r) => from <= r.date && r.date <= to);
    const hours = inside.reduce((sum, r) => sum + r.durationHours, 0);
    if (hours > most) [most, best] = [hours, inside];
  }
  return best.filter(isOther);
}

/**
 * The reasons an outside row makes someone unavailable for the target shift,
 * naming the other shift and its schedule: `already working ...` for an
 * overlap, and the generator's rest wording followed by the other shift.
 */
export function outsideConflictReasons(
  target: ShiftTimes,
  rows: readonly OutsideShiftRow[],
): { overlap: string[]; restBefore: string[]; restAfter: string[] } {
  const out = {
    overlap: [] as string[],
    restBefore: [] as string[],
    restAfter: [] as string[],
  };
  for (const r of rows) {
    const c = conflictBetween(target, r);
    if (!c) continue;
    const label = otherShiftLabel(r);
    const list = out[c.kind];
    let text: string;
    if (c.kind === "overlap") text = `already working ${label}`;
    else if (c.kind === "restBefore")
      text = `insufficient rest (${c.gapHours.toFixed(1)}h, need 10h) after working ${label}`;
    else
      text = `next shift starts too soon after this one (${c.gapHours.toFixed(1)}h gap, need 10h): working ${label}`;
    if (!list.includes(text)) list.push(text);
  }
  return out;
}
