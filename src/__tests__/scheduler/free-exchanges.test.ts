/**
 * Balanced takes the weekend exchanges that cost nothing (founder, 2026-12-06).
 *
 * Before, the Balanced schedule left weekend exchanges undone that made
 * weekends more even at no price a manager can see (same dollars, same
 * overtime, same coverage, no preference lost), and the Fairness card then
 * offered them "at the same cost"; a Cost schedule could even come out more
 * even than Balanced. Now the generation job applies those exchanges to
 * Balanced itself, all or nothing, and only when they are free:
 *  - every nurse keeps exactly the hours she had, and no nurse has more
 *    overtime hours in any week (so the cost cannot rise at any rate);
 *  - the schedule covers as well (places, charge nurse, supervisor);
 *  - it is kinder by the Fairness test (isKinder): better on weekends,
 *    preferences or staff overtime, and worse on none.
 */
import { describe, it, expect, vi } from "vitest";
import { takeFreeFairnessExchanges } from "@/lib/engine/scheduler/runner";
import { relievableOvertime } from "@/lib/engine/scheduler/overtime-relief";
import type {
  AssignmentDraft,
  GenerationResult,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// The runner module opens the database on import; nothing here reads it.
vi.mock("@/db", () => ({ db: {}, sqlite: {} }));

const UNIT = "Med-Surg";
// Two weeks, Monday 2 Feb 2026 to Sunday 15 Feb 2026.
const day = (id: string, date: string, extra: Partial<ShiftInfo> = {}) =>
  makeShift({ id, date, unit: UNIT, requiredStaffCount: 1, ...extra });
const W1 = {
  mon: day("w1-mon", "2026-02-02"),
  tue: day("w1-tue", "2026-02-03"),
  thu: day("w1-thu", "2026-02-05"),
  sat: day("w1-sat", "2026-02-07"),
};
const W2 = {
  mon: day("w2-mon", "2026-02-09"),
  tue: day("w2-tue", "2026-02-10"),
  thu: day("w2-thu", "2026-02-12"),
  sat: day("w2-sat", "2026-02-14"),
};
const ALL = [...Object.values(W1), ...Object.values(W2)];

const nurse = (id: string, extra: Partial<StaffInfo> = {}) =>
  makeStaff({ id, firstName: id, homeUnit: UNIT, ...extra });

function ctxOf(
  staff: StaffInfo[],
  shifts: ShiftInfo[] = ALL,
): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: UNIT },
    scheduleUnit: UNIT,
    publicHolidays: [],
    priorAssignments: [],
  };
}

function on(
  staffId: string,
  shift: ShiftInfo,
  isChargeNurse = false,
): AssignmentDraft {
  return {
    shiftId: shift.id,
    staffId,
    date: shift.date,
    shiftType: shift.shiftType,
    startTime: shift.startTime,
    endTime: shift.endTime,
    durationHours: shift.durationHours,
    unit: shift.unit,
    isChargeNurse,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}
const result = (assignments: AssignmentDraft[]): GenerationResult => ({
  assignments,
  understaffed: [],
});
const pairs = (list: AssignmentDraft[]) =>
  list.map((a) => `${a.shiftId}:${a.staffId}`).sort();

// Balanced: `a` works both Saturdays, `b` both Mondays. One exchange (a's
// second Saturday for b's second Monday) gives each one weekend shift.
const uneven = () => [
  on("a", W1.sat),
  on("a", W2.sat),
  on("b", W1.mon),
  on("b", W2.mon),
];
const evened = () => [
  on("a", W1.sat),
  on("a", W2.mon),
  on("b", W1.mon),
  on("b", W2.sat),
];

describe("takeFreeFairnessExchanges", () => {
  it("takes an exchange that evens weekends and costs nothing", () => {
    const ctx = ctxOf([nurse("a"), nurse("b")]);
    const out = takeFreeFairnessExchanges(result(uneven()), ctx, () =>
      evened(),
    );
    expect(out.taken).toBe(true);
    expect(out.reason).toBeNull();
    expect(out.changed).toBe(2);
    expect(pairs(out.result.assignments)).toEqual(pairs(evened()));
  });

  it("keeps Balanced as it is when the sweep finds nothing", () => {
    const ctx = ctxOf([nurse("a"), nurse("b")]);
    const input = result(uneven());
    const out = takeFreeFairnessExchanges(input, ctx, (list) => list);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("nothing_found");
    expect(out.changed).toBe(0);
    expect(out.result).toBe(input);
  });

  it("refuses exchanges that cost a nurse a preference, although weekends are more even", () => {
    // `a` prefers Mondays off; the exchange puts her on a Monday.
    const prefersMondayOff = {
      preferredShift: "any",
      maxHoursPerWeek: 40,
      maxConsecutiveDays: 5,
      preferredDaysOff: ["Monday"],
      avoidWeekends: false,
    };
    const ctx = ctxOf([
      nurse("a", { preferences: prefersMondayOff }),
      nurse("b"),
    ]);
    const input = result(uneven());
    const out = takeFreeFairnessExchanges(input, ctx, () => evened());
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("not_kinder");
    expect(out.result).toBe(input);
  });

  it("refuses exchanges that make runs of weekends in a row worse, although weekends are more even (1.24.0)", () => {
    // The unit allows 1 weekend in a row. `a` works both Saturdays (a run of
    // 2: over by 1). `b` works Saturdays 21 and 28 Feb in the next schedules.
    // The exchange gives `b` 14 Feb: `a` is fixed, but `b` now works three
    // weekends in a row, so the longest run over the maximum rises from 1 to
    // 2. It is kinder on weekend shares and costs nothing; refused.
    const ctx: SchedulerContext = {
      ...ctxOf([nurse("a"), nurse("b")]),
      unitConfig: {
        ...defaultUnitConfig,
        name: UNIT,
        maxConsecutiveWeekends: 1,
      },
      priorAssignments: ["2026-02-21", "2026-02-28"].map((date) => ({
        ...on("b", W2.sat),
        shiftId: `outside:b:${date}`,
        date,
        outside: true,
        outsideWindow: "after" as const,
      })),
    };
    const input = result(uneven());
    const out = takeFreeFairnessExchanges(input, ctx, () => evened());
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("weekend_runs");
    expect(out.result).toBe(input);
  });

  it("refuses exchanges that change how many hours a nurse works", () => {
    // `a` gives a Saturday away and takes nothing back: weekends are even
    // (one each), but `b` now works three shifts and `a` one.
    const ctx = ctxOf([nurse("a"), nurse("b")]);
    const input = result(uneven());
    const out = takeFreeFairnessExchanges(input, ctx, () => [
      on("a", W1.sat),
      on("b", W2.sat),
      on("b", W1.mon),
      on("b", W2.mon),
    ]);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("paid_hours");
    expect(out.result).toBe(input);
  });

  it("refuses exchanges that add overtime hours, although every nurse keeps her total hours", () => {
    // Before: each works two shifts a week (24 h). `a` holds both Saturdays.
    const before = [
      on("a", W1.mon),
      on("a", W1.sat),
      on("a", W2.mon),
      on("a", W2.sat),
      on("b", W1.tue),
      on("b", W1.thu),
      on("b", W2.tue),
      on("b", W2.thu),
    ];
    // After: one Saturday each, but all four of each nurse's shifts fall in
    // one week (48 h): 8 hours of overtime each, the same 48 hours in total.
    const after = [
      on("a", W1.mon),
      on("a", W1.tue),
      on("a", W1.thu),
      on("a", W1.sat),
      on("b", W2.mon),
      on("b", W2.tue),
      on("b", W2.thu),
      on("b", W2.sat),
    ];
    const ctx = ctxOf([nurse("a"), nurse("b")]);
    const input = result(before);
    const out = takeFreeFairnessExchanges(input, ctx, () => after);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("paid_hours");
    expect(out.result).toBe(input);
  });

  it("refuses exchanges that leave a shift without its charge nurse", () => {
    const charge = { requiresChargeNurse: true };
    const s1 = day("w1-sat", "2026-02-07", charge);
    const s2 = day("w2-sat", "2026-02-14", charge);
    const shifts = [W1.mon, s1, W2.mon, s2];
    const a = nurse("a", {
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const ctx = ctxOf([a, nurse("b")], shifts);
    const input = result([
      on("a", s1, true),
      on("a", s2, true),
      on("b", W1.mon),
      on("b", W2.mon),
    ]);
    // `b` cannot be charge: the second Saturday loses its charge nurse.
    const out = takeFreeFairnessExchanges(input, ctx, () => [
      on("a", s1, true),
      on("a", W2.mon),
      on("b", W1.mon),
      on("b", s2),
    ]);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("coverage");
    expect(out.result).toBe(input);
  });

  it("the exchanged schedule carries overtime flags re-read in calendar order, and what is still short", () => {
    const ctx = ctxOf([nurse("a"), nurse("b")]);
    const out = takeFreeFairnessExchanges(result(uneven()), ctx, () =>
      evened(),
    );
    expect(out.result.assignments.every((x) => x.isOvertime === false)).toBe(
      true,
    );
    expect(Array.isArray(out.result.understaffed)).toBe(true);
  });

  it("with the real guarded sweep, a nurse who holds every Saturday shares them", () => {
    // Four weeks; `a` holds all four Saturdays, `b` four Mondays.
    const weeks = ["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"];
    const sat = (mon: string) => {
      const d = new Date(`${mon}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 5);
      return d.toISOString().slice(0, 10);
    };
    const mons = weeks.map((w, i) => day(`mon${i}`, w));
    const sats = weeks.map((w, i) => day(`sat${i}`, sat(w)));
    const ctx = ctxOf([nurse("a"), nurse("b")], [...mons, ...sats]);
    const input = result([
      ...sats.map((s) => on("a", s)),
      ...mons.map((s) => on("b", s)),
    ]);
    const out = takeFreeFairnessExchanges(input, ctx);
    expect(out.taken).toBe(true);
    const weekends = (id: string) =>
      out.result.assignments.filter(
        (x) => x.staffId === id && x.shiftId.startsWith("sat"),
      ).length;
    expect(weekends("a")).toBe(2);
    expect(weekends("b")).toBe(2);
    // Nobody's hours changed.
    expect(
      out.result.assignments.filter((x) => x.staffId === "a"),
    ).toHaveLength(4);
    expect(
      out.result.assignments.filter((x) => x.staffId === "b"),
    ).toHaveLength(4);
  });

  // ── Found by the review of this change ─────────────────────────────────────

  it("one exchange that is not free does not cost Balanced the free ones: shifts of different lengths are simply not exchanged", () => {
    // Six weeks; `a` holds five Saturdays, `b` six Mondays, one of them an
    // 8-hour shift. Exchanging that Monday for a 12-hour Saturday would change
    // both nurses' hours; the others are free and are taken.
    const mondays = [
      "2026-02-02",
      "2026-02-09",
      "2026-02-16",
      "2026-02-23",
      "2026-03-02",
      "2026-03-09",
    ];
    const plus = (iso: string, n: number) => {
      const d = new Date(`${iso}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const mons = mondays.map((m, i) =>
      day(`mon${i}`, m, i === 0 ? { durationHours: 8, endTime: "15:00" } : {}),
    );
    const sats = mondays.slice(0, 5).map((m, i) => day(`sat${i}`, plus(m, 5)));
    const ctx = ctxOf([nurse("a"), nurse("b")], [...mons, ...sats]);
    const input = result([
      ...sats.map((s) => on("a", s)),
      ...mons.map((s) => on("b", s)),
    ]);
    const out = takeFreeFairnessExchanges(input, ctx);
    expect(out.taken).toBe(true);
    const saturdays = (id: string) =>
      out.result.assignments.filter(
        (x) => x.staffId === id && x.shiftId.startsWith("sat"),
      ).length;
    expect(saturdays("a")).toBeLessThan(5);
    expect(saturdays("b")).toBeGreaterThan(0);
    // The 8-hour Monday stays with `b`, and each nurse keeps her hours.
    expect(
      out.result.assignments.find((x) => x.shiftId === "mon0")?.staffId,
    ).toBe("b");
    const hours = (id: string) =>
      out.result.assignments
        .filter((x) => x.staffId === id)
        .reduce((n, x) => n + x.durationHours, 0);
    expect(hours("a")).toBe(60);
    expect(hours("b")).toBe(68);
  });

  it("an on-call shift is never exchanged for a paid one: on-call hours are not paid hours", () => {
    // `a` holds four on-call Saturdays, `b` four paid Mondays, all 12 hours.
    // An exchange keeps everybody's hours on paper but gives `a` paid hours
    // she did not have.
    const weeks = ["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"];
    const sat = (mon: string) => {
      const d = new Date(`${mon}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 5);
      return d.toISOString().slice(0, 10);
    };
    const mons = weeks.map((w, i) => day(`mon${i}`, w));
    const sats = weeks.map((w, i) =>
      day(`sat${i}`, sat(w), { shiftType: "on_call" }),
    );
    const ctx = ctxOf([nurse("a"), nurse("b")], [...mons, ...sats]);
    const input = result([
      ...sats.map((s) => on("a", s)),
      ...mons.map((s) => on("b", s)),
    ]);
    const out = takeFreeFairnessExchanges(input, ctx);
    expect(
      out.result.assignments.filter(
        (x) => x.staffId === "a" && x.shiftType !== "on_call",
      ),
    ).toEqual([]);
  });

  it("refuses exchanges that move overtime pay onto this schedule from a nurse's hours in another unit", () => {
    // `b`, week 1: own Monday, Tuesday and Wednesday in another unit, own
    // Thursday, 8 hours in another unit on Friday: 56 hours. Her hours pass 40
    // on Thursday, so this schedule pays 8 premium hours. Exchange her Thursday
    // for a Saturday: the week is still 56 hours, but the hours over 40 now
    // fall on Friday (the other unit, 4) and on her own Saturday (12).
    const other = (id: string, date: string, hours = 12) =>
      ({
        ...on("b", day(id, date, { unit: "ICU", durationHours: hours })),
        outside: true,
      }) as AssignmentDraft;
    const ctx: SchedulerContext = {
      ...ctxOf([nurse("a"), nurse("b", { crossTrainedUnits: ["ICU"] })]),
      priorAssignments: [
        other("o-tue", "2026-02-03"),
        other("o-wed", "2026-02-04"),
        other("o-fri", "2026-02-06", 8),
      ],
    };
    const input = result([
      on("a", W1.sat),
      on("a", W2.sat),
      on("b", W1.mon),
      on("b", W1.thu),
      on("b", W2.mon),
    ]);
    const out = takeFreeFairnessExchanges(input, ctx, () => [
      on("a", W1.thu),
      on("a", W2.sat),
      on("b", W1.mon),
      on("b", W1.sat),
      on("b", W2.mon),
    ]);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("paid_hours");
    expect(out.result).toBe(input);
  });

  it("refuses exchanges after which overtime relief would find a move it did not have", () => {
    // `d` is the only charge nurse: Mon, Tue and Wed days as charge, and
    // Saturday night as her fourth shift (overtime). `a` works Saturday day
    // and Sunday night, so rest keeps her off Saturday night; `b` is at 36
    // hours, two of her shifts as charge (so `a` cannot take them to free
    // her). Nothing can relieve the overtime.
    const charge = { requiresChargeNurse: true };
    const night = { shiftType: "night", startTime: "19:00", endTime: "07:00" };
    const s = {
      mon: day("mon", "2026-02-02", charge),
      tue: day("tue", "2026-02-03", charge),
      wed: day("wed", "2026-02-04", charge),
      tueN: day("tueN", "2026-02-03", { ...night, ...charge }),
      thu: day("thu", "2026-02-05", charge),
      friN: day("friN", "2026-02-06", night),
      satD: day("satD", "2026-02-07"),
      satN: day("satN", "2026-02-07", night),
      sunN: day("sunN", "2026-02-08", night),
    };
    const canCharge = { icuCompetencyLevel: 4, isChargeNurseQualified: true };
    const staff = [nurse("a"), nurse("b", canCharge), nurse("d", canCharge)];
    const ctx = ctxOf(staff, Object.values(s));
    const dRows = [
      on("d", s.mon, true),
      on("d", s.tue, true),
      on("d", s.wed, true),
      on("d", s.satN),
    ];
    const before = [
      ...dRows,
      on("a", s.satD),
      on("a", s.sunN),
      on("b", s.tueN, true),
      on("b", s.thu, true),
      on("b", s.friN),
    ];
    // The exchange: a's Saturday day for b's Friday night. Weekends are more
    // even (a 1, b 1, d 1 instead of a 2, b 0, d 1) and nobody's hours change,
    // but `a` is now free on Saturday night at 24 hours.
    const after = [
      ...dRows,
      on("a", s.friN),
      on("a", s.sunN),
      on("b", s.tueN, true),
      on("b", s.thu, true),
      on("b", s.satD),
    ];
    expect(relievableOvertime(before, ctx)).toEqual([]);
    expect(relievableOvertime(after, ctx).length).toBeGreaterThan(0);
    const input = result(before);
    const out = takeFreeFairnessExchanges(input, ctx, () => after);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("relievable_overtime");
    expect(out.result).toBe(input);
  });

  it("refuses exchanges that leave a Level 1 nurse without her Level 5 preceptor", () => {
    // Both Saturdays hold the orientee with `a` (Level 5). The exchange gives
    // the second Saturday to `b` (Level 3).
    const two = { requiredStaffCount: 2 };
    const s1 = day("w1-sat", "2026-02-07", two);
    const s2 = day("w2-sat", "2026-02-14", two);
    const staff = [
      nurse("a", { icuCompetencyLevel: 5 }),
      nurse("b"),
      nurse("orientee", { icuCompetencyLevel: 1, weekendExempt: true }),
    ];
    const ctx = ctxOf(staff, [W1.mon, s1, W2.mon, s2]);
    const input = result([
      on("a", s1),
      on("orientee", s1),
      on("a", s2),
      on("orientee", s2),
      on("b", W1.mon),
      on("b", W2.mon),
    ]);
    const out = takeFreeFairnessExchanges(input, ctx, () => [
      on("a", s1),
      on("orientee", s1),
      on("b", s2),
      on("orientee", s2),
      on("b", W1.mon),
      on("a", W2.mon),
    ]);
    expect(out.taken).toBe(false);
    expect(out.reason).toBe("preceptor");
    expect(out.result).toBe(input);
  });
});
