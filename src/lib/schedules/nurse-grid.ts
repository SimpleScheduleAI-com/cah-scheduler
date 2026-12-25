/**
 * The "By nurse" view of a schedule: staff down the side, days across, as on the
 * unit's wall. Pure: what each row, box and cover figure holds; the drawing is
 * `nurse-grid.tsx`. Hours come from `hoursAgainstContract`, cover from the
 * shifts' own coverage: nothing is worked out a second time here.
 */
import { formatDateAs, formatDay } from "@/lib/date/display";
import { addDays, isWeekend } from "@/lib/date/week";
import { shiftState, type ShiftState } from "@/lib/schedules/shift-state";
import { formatCounts, type Coverage } from "@/lib/staffing/coverage";
import { roleLabel } from "@/lib/staffing/labels";
import type { ShiftNeed } from "@/lib/staffing/need";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import { countOf } from "@/lib/text/count";

export interface NurseGridPerson {
  id: string;
  firstName: string;
  lastName: string;
  /** stored role ("RN" | "LPN" | "CNA") */
  role: string;
  employmentType: string;
  canBeCharge: boolean;
  /** Hours worked in this schedule. */
  scheduledHours: number;
}
export interface NurseGridLeave {
  staffId: string;
  startDate: string;
  endDate: string;
}
export interface NurseGridHoliday {
  date: string;
  name: string;
}

/** What the grid reads of a shift; the page's own shift goes in and comes back. */
export interface NurseGridShift {
  id: string;
  date: string;
  shiftType: string;
  requiredStaffCount: number;
  requiresChargeNurse: boolean;
  need?: ShiftNeed;
  coverage?: Coverage;
  assignments: { staffId: string; status: string; isChargeNurse: boolean }[];
}

export interface NurseGridFlag {
  shiftId: string;
  staffId?: string;
  description: string;
}

export interface NurseGridInput<S extends NurseGridShift> {
  startDate: string;
  endDate: string;
  shifts: readonly S[];
  people: readonly NurseGridPerson[];
  leave: readonly NurseGridLeave[];
  holidays: readonly NurseGridHoliday[];
  /** The rows of "Hours against contract". */
  contract: readonly {
    staffId: string;
    contractHours: number;
    scheduledHours: number;
    difference: number;
  }[];
  ruleBroken: readonly NurseGridFlag[];
  fairnessFlags: readonly NurseGridFlag[];
  today: string;
}

export interface GridDay {
  date: string;
  letter: string;
  dayOfMonth: string;
  /** "Jan" on the first day and on the 1st; otherwise null. */
  month: string | null;
  isWeekend: boolean;
  isToday: boolean;
  holiday: string | null;
  /** The whole of it in words: "Fri, Jan 1, holiday: New Year's Day". */
  label: string;
}

export interface GridWork<S> {
  shift: S;
  letter: string;
  charge: boolean;
  /** Set when a flag is about this person on this shift. */
  state: "ruleBroken" | "fairnessFlag" | null;
  /** Those flags' own words. */
  notes: string[];
}

export interface GridCell<S> {
  date: string;
  work: GridWork<S>[];
  onLeave: boolean;
  /** Empty when off. */
  label: string;
}

export interface GridHours {
  text: string;
  /** "−12" or "+12"; null at contract, or without one. */
  mark: string | null;
  label: string;
}

export interface GridRow<S> {
  person: NurseGridPerson;
  name: string;
  cells: GridCell<S>[];
  hours: GridHours;
}

export interface GridCover {
  state: ShiftState;
  text: string;
  short: boolean;
  noCharge: boolean;
  extra: number;
  notes: string[];
  label: string;
}

export interface NurseGrid<S> {
  days: GridDay[];
  groups: { label: string; isAgency: boolean; rows: GridRow<S>[] }[];
  /** Null on a day without that shift. */
  cover: {
    name: string;
    cells: ((GridCover & { shift: S }) | null)[];
  }[];
}

/** An evening or on-call shift is left from older data; its hours count, so it shows. */
const SHIFTS: Record<string, { letter: string; words: string }> = {
  day: { letter: "D", words: "day shift" },
  night: { letter: "N", words: "night shift" },
  evening: { letter: "E", words: "evening shift" },
  on_call: { letter: "C", words: "on call" },
};
const shiftWords = (type: string) =>
  SHIFTS[type] ?? { letter: "?", words: type };

const STATE_WORDS = {
  ruleBroken: "rule broken",
  fairnessFlag: "fairness flag",
} as const;

const ROLES = ["RN", "LPN", "CNA"];
const isAgency = (p: NurseGridPerson) => p.employmentType === "agency";

function daysOf(
  start: string,
  end: string,
  holidays: readonly NurseGridHoliday[],
  today: string,
): GridDay[] {
  const names = new Map(holidays.map((h) => [h.date, h.name]));
  const days: GridDay[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const holiday = names.get(date) ?? null;
    const isToday = date === today;
    days.push({
      date,
      letter: formatDateAs(date, "EEEEE"),
      dayOfMonth: formatDateAs(date, "d"),
      month:
        date === start || date.endsWith("-01")
          ? formatDateAs(date, "MMM")
          : null,
      isWeekend: isWeekend(date),
      isToday,
      holiday,
      label: [
        formatDay(date),
        ...(holiday ? [`holiday: ${holiday}`] : []),
        ...(isToday ? ["today"] : []),
      ].join(", "),
    });
  }
  return days;
}

function hoursOf(
  person: NurseGridPerson,
  row: NurseGridInput<NurseGridShift>["contract"][number] | undefined,
): GridHours {
  if (!row)
    return {
      text: `${person.scheduledHours} h`,
      mark: null,
      label: `${person.scheduledHours} hours, no contract hours here`,
    };
  const off = Math.abs(row.difference);
  const side = row.difference < 0 ? "under" : "over";
  return {
    text: `${row.scheduledHours} / ${row.contractHours} h`,
    mark: off === 0 ? null : `${row.difference < 0 ? "−" : "+"}${off}`,
    label: `${row.scheduledHours} of ${row.contractHours} contract hours${off === 0 ? "" : `, ${off} ${side} contract`}`,
  };
}

/**
 * How a shift's cover shows: places filled of places needed, as counted for the
 * "By day" boxes, and the same state. A flag about one person is on that
 * person's row, so `ruleBroken` holds only what is about the shift itself.
 */
export function coverOf(
  shift: NurseGridShift,
  ruleBroken: string[],
): GridCover {
  const working = shift.assignments.filter((a) => isWorkingStatus(a.status));
  const needed = shift.need?.total ?? shift.requiredStaffCount;
  const open = shift.coverage?.shortTotal ?? 0;
  const extra = open > 0 ? 0 : (shift.coverage?.surplus ?? 0);
  const filled = shift.coverage ? needed - open : working.length;
  const hasCharge = working.some((a) => a.isChargeNurse);
  const noCharge = shift.requiresChargeNurse && !hasCharge;
  return {
    state: shiftState({
      ruleBroken: ruleBroken.length > 0,
      fairnessFlag: false,
      coverage: shift.coverage,
      requiresChargeNurse: shift.requiresChargeNurse,
      hasCharge,
      working: working.length,
    }),
    text: `${filled}/${needed}`,
    short: open > 0,
    noCharge,
    extra,
    notes: ruleBroken,
    label: [
      `${formatDay(shift.date)}, ${shiftWords(shift.shiftType).words}: ${filled} of ${countOf(needed, "place")} filled`,
      ...(open > 0 ? [`short ${formatCounts(shift.coverage!.short)}`] : []),
      ...(extra > 0 ? [`${extra} extra`] : []),
      ...(noCharge ? ["no charge nurse"] : []),
      ...(ruleBroken.length > 0 ? [STATE_WORDS.ruleBroken] : []),
    ].join(", "),
  };
}

export function buildNurseGrid<S extends NurseGridShift>(
  input: NurseGridInput<S>,
): NurseGrid<S> {
  const days = daysOf(
    input.startDate,
    input.endDate,
    input.holidays,
    input.today,
  );
  const contract = new Map(input.contract.map((r) => [r.staffId, r]));

  // Flags by shift and person; "" for what is about the shift itself.
  const flagsBy = (flags: readonly NurseGridFlag[]) => {
    const map = new Map<string, string[]>();
    for (const f of flags) {
      const key = `${f.shiftId}|${f.staffId ?? ""}`;
      map.set(key, [...(map.get(key) ?? []), f.description]);
    }
    return (shiftId: string, staffId = "") =>
      map.get(`${shiftId}|${staffId}`) ?? [];
  };
  const broken = flagsBy(input.ruleBroken);
  const fairness = flagsBy(input.fairnessFlags);

  const work = new Map<string, GridWork<S>[]>();
  for (const shift of input.shifts) {
    for (const a of shift.assignments) {
      if (!isWorkingStatus(a.status)) continue;
      const hard = broken(shift.id, a.staffId);
      const soft = fairness(shift.id, a.staffId);
      const key = `${a.staffId}|${shift.date}`;
      work.set(key, [
        ...(work.get(key) ?? []),
        {
          shift,
          letter: shiftWords(shift.shiftType).letter,
          charge: a.isChargeNurse,
          state:
            hard.length > 0
              ? "ruleBroken"
              : soft.length > 0
                ? "fairnessFlag"
                : null,
          notes: [...hard, ...soft],
        },
      ]);
    }
  }

  const rowOf = (person: NurseGridPerson): GridRow<S> => {
    const name = `${person.firstName} ${person.lastName}`;
    const leave = input.leave.filter((l) => l.staffId === person.id);
    return {
      person,
      name,
      hours: hoursOf(person, contract.get(person.id)),
      cells: days.map(({ date }) => {
        const here = work.get(`${person.id}|${date}`) ?? [];
        const onLeave = leave.some(
          (l) => l.startDate <= date && date <= l.endDate,
        );
        const said = here.map((w) =>
          [
            shiftWords(w.shift.shiftType).words,
            ...(w.charge ? ["charge nurse"] : []),
            ...(w.state ? [STATE_WORDS[w.state]] : []),
          ].join(", "),
        );
        if (onLeave)
          said.push(
            here.length > 0 ? "also on approved leave" : "approved leave",
          );
        return {
          date,
          work: here,
          onLeave,
          label:
            said.length > 0
              ? `${name}, ${formatDay(date)}: ${said.join(", ")}`
              : "",
        };
      }),
    };
  };

  const byName = (a: NurseGridPerson, b: NurseGridPerson) =>
    Number(b.canBeCharge) - Number(a.canBeCharge) ||
    a.firstName.localeCompare(b.firstName) ||
    a.lastName.localeCompare(b.lastName) ||
    a.id.localeCompare(b.id);
  const own = input.people.filter((p) => !isAgency(p));
  const otherRoles = [...new Set(own.map((p) => p.role))]
    .filter((r) => !ROLES.includes(r))
    .sort();
  const groups = [
    ...[...ROLES, ...otherRoles].map((role) => ({
      label: roleLabel(role),
      isAgency: false,
      people: own.filter((p) => p.role === role),
    })),
    { label: "Agency", isAgency: true, people: input.people.filter(isAgency) },
  ]
    .filter((g) => g.people.length > 0)
    .map(({ people, ...g }) => ({
      ...g,
      rows: people.sort(byName).map(rowOf),
    }));

  const cover = (["day", "night"] as const).map((type) => {
    const byDate = new Map<string, S>();
    // The first of each type, as in the "By day" view.
    for (const s of input.shifts)
      if (s.shiftType === type && !byDate.has(s.date)) byDate.set(s.date, s);
    return {
      name: type === "day" ? "Day" : "Night",
      cells: days.map(({ date }) => {
        const shift = byDate.get(date);
        return shift ? { ...coverOf(shift, broken(shift.id)), shift } : null;
      }),
    };
  });

  return { days, groups, cover };
}
