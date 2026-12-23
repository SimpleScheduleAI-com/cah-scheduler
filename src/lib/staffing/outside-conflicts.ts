/**
 * How another shift of the same person relates to a shift being considered
 * (overlap, rest before, rest after), and the wording that names a shift in
 * another unit. Pure: no database access, so the generator's eligibility
 * reasons can use it.
 */
import { formatDay } from "@/lib/date/display";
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
}

/**
 * The reasons an outside row makes someone unavailable for the target shift,
 * naming the other unit: `working <Unit> <Shift name>` for an overlap, and the
 * generator's rest wording followed by the other unit's shift for rest.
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
    const label = `${r.unit} ${r.shiftName ?? r.shiftType}`;
    const list = out[c.kind];
    let text: string;
    if (c.kind === "overlap") text = `working ${label}`;
    else if (c.kind === "restBefore")
      text = `insufficient rest (${c.gapHours.toFixed(1)}h, need 10h) after working ${label} on ${formatDay(r.date)}`;
    else
      text = `next shift starts too soon after this one (${c.gapHours.toFixed(1)}h gap, need 10h): working ${label} on ${formatDay(r.date)}`;
    if (!list.includes(text)) list.push(text);
  }
  return out;
}
