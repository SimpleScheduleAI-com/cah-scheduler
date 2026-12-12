/**
 * Which assignments the Cost row changes compared with the Fairness row, shift by shift.
 * Pure, no database: the scenarios route reads the shift dates, types and names
 * and the staff names and hands them in; the page prints the list.
 *
 * "Joins" are the same pairs `comparePairs` counts as changed (a pair the
 * variant has and the Fairness row does not), so the joins of all the changes add up to
 * the number the card already prints. A shift that is not in `shiftInfo` (the
 * schedule was regenerated since) is left out.
 */
import { formatDateAs } from "@/lib/date/display";

export interface ShiftChange {
  shiftId: string;
  /** YYYY-MM-DD */
  date: string;
  /** "day" | "night" | ... */
  shiftType: string;
  /** The shift definition's name when known, else "". */
  shiftName: string;
  /** People on this shift in the variant and not in the Fairness row (full names, sorted). */
  joins: string[];
  /** People on this shift in the Fairness row and not in the variant (full names, sorted). */
  leaves: string[];
}

interface Pair {
  shiftId: string;
  staffId: string;
}

const byName = (a: string, b: string) => a.localeCompare(b);

export function variantChanges(
  fairness: Pair[],
  variant: Pair[],
  shiftInfo: Map<
    string,
    { date: string; shiftType: string; shiftName?: string }
  >,
  staffName: (staffId: string) => string,
): ShiftChange[] {
  const staffOn = (rows: Pair[]) => {
    const m = new Map<string, Set<string>>();
    for (const r of rows) {
      let set = m.get(r.shiftId);
      if (!set) m.set(r.shiftId, (set = new Set()));
      set.add(r.staffId);
    }
    return m;
  };
  const b = staffOn(fairness);
  const v = staffOn(variant);

  const changes: ShiftChange[] = [];
  for (const shiftId of new Set([...b.keys(), ...v.keys()])) {
    const info = shiftInfo.get(shiftId);
    if (!info) continue;
    const inB = b.get(shiftId) ?? new Set<string>();
    const inV = v.get(shiftId) ?? new Set<string>();
    const joins = [...inV].filter((id) => !inB.has(id)).map(staffName);
    const leaves = [...inB].filter((id) => !inV.has(id)).map(staffName);
    if (joins.length === 0 && leaves.length === 0) continue;
    changes.push({
      shiftId,
      date: info.date,
      shiftType: info.shiftType,
      shiftName: info.shiftName ?? "",
      joins: joins.sort(byName),
      leaves: leaves.sort(byName),
    });
  }
  return changes.sort(
    (x, y) =>
      x.date.localeCompare(y.date) ||
      x.shiftType.localeCompare(y.shiftType) ||
      x.shiftId.localeCompare(y.shiftId),
  );
}

/** "A", "A and B", "A, B and C". */
function nameList(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One change in plain words: "Carol Ramirez instead of Angela Torres". */
export function changeSentence(c: ShiftChange): string {
  if (c.joins.length > 0 && c.leaves.length > 0)
    return `${nameList(c.joins)} instead of ${nameList(c.leaves)}`;
  if (c.joins.length > 0) return `${nameList(c.joins)} added`;
  return `${nameList(c.leaves)} taken off`;
}

/** The card lists this many shifts and then says how many more there are. */
export const CHANGES_SHOWN = 40;

/** "Mon, Feb 8 · Night": the date and the kind of shift, for a row's first column. */
export function changeShiftLabel(c: ShiftChange): string {
  const words = c.shiftType.replace(/_/g, " ");
  const type = words.charAt(0).toUpperCase() + words.slice(1);
  return `${formatDateAs(c.date, "EEE, MMM d")} · ${type}`;
}

/**
 * The summary of the collapsed list. `assignments` is the card's own number
 * ("Changes N of M assignments": people who work a shift in the variant and
 * not in the Fairness row), so the two lines never disagree; `shifts` is the number of
 * rows, named only when it differs (two people changing on one shift).
 */
export function changesSummary(assignments: number, shifts: number): string {
  const what = `See the ${assignments} ${assignments === 1 ? "change" : "changes"}`;
  return assignments === shifts
    ? what
    : `${what}, on ${shifts} ${shifts === 1 ? "shift" : "shifts"}`;
}

/** The last line when the list is cut at CHANGES_SHOWN; null when all are shown. */
export function moreChangesLine(count: number): string | null {
  const more = count - CHANGES_SHOWN;
  if (more <= 0) return null;
  return `and ${more} more ${more === 1 ? "shift" : "shifts"}`;
}
