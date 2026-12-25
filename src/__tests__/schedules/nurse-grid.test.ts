/** The "By nurse" view: who gets a row, in which order, and what each box holds. */
import { describe, expect, it } from "vitest";
import {
  buildNurseGrid,
  coverOf,
  type NurseGridInput,
  type NurseGridPerson,
} from "@/lib/schedules/nurse-grid";
import type { Coverage } from "@/lib/staffing/coverage";
import type { ShiftNeed } from "@/lib/staffing/need";

const person = (
  id: string,
  over: Partial<NurseGridPerson> = {},
): NurseGridPerson => ({
  id,
  firstName: id,
  lastName: "Test",
  role: "RN",
  employmentType: "full_time",
  canBeCharge: false,
  scheduledHours: 0,
  fromUnit: null,
  ...over,
});

const counts = (rn: number) => ({ rn, lvn: 0, cna: 0, anyRole: 0 });
const need = (total: number) =>
  ({ total, typed: true, rn: total, lvn: 0, cna: 0, anyRole: 0 }) as ShiftNeed;
const coverage = (short: number, surplus = 0) =>
  ({ short: counts(short), shortTotal: short, surplus }) as Coverage;

const shift = (
  id: string,
  date: string,
  shiftType: string,
  people: [string, Partial<{ isChargeNurse: boolean; status: string }>?][] = [],
  over: Record<string, unknown> = {},
) => ({
  id,
  date,
  shiftType,
  requiredStaffCount: 2,
  requiresChargeNurse: true,
  need: need(2),
  coverage: coverage(2 - Math.min(people.length, 2)),
  assignments: people.map(([staffId, a]) => ({
    staffId,
    status: "assigned",
    isChargeNurse: false,
    ...a,
  })),
  ...over,
});

const grid = (over: Partial<NurseGridInput<ReturnType<typeof shift>>> = {}) =>
  buildNurseGrid({
    startDate: "2027-01-01",
    endDate: "2027-01-05",
    shifts: [],
    people: [],
    leave: [],
    holidays: [],
    contract: [],
    ruleBroken: [],
    fairnessFlags: [],
    today: "2026-12-25",
    ...over,
  });

const cell = (g: ReturnType<typeof grid>, name: string, date: string) =>
  g.groups
    .flatMap((x) => x.rows)
    .find((r) => r.person.id === name)!
    .cells.find((c) => c.date === date)!;

describe("the days", () => {
  it("has every day of the period, with weekends, holidays and today marked", () => {
    const g = grid({
      holidays: [{ date: "2027-01-01", name: "New Year's Day" }],
      today: "2027-01-05",
    });
    expect(g.days.map((d) => [d.letter, d.dayOfMonth])).toEqual([
      ["F", "1"],
      ["S", "2"],
      ["S", "3"],
      ["M", "4"],
      ["T", "5"],
    ]);
    expect(g.days.filter((d) => d.isWeekend).map((d) => d.date)).toEqual([
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(g.days[0].label).toBe("Fri, Jan 1, holiday: New Year's Day");
    expect(g.days[4].label).toBe("Tue, Jan 5, today");
  });

  it("names the month on the first day and where a month begins", () => {
    const g = grid({ startDate: "2027-01-30", endDate: "2027-02-02" });
    expect(g.days.map((d) => d.month)).toEqual(["Jan", null, "Feb", null]);
  });
});

describe("the rows", () => {
  it("groups RN, LVN, CNA, then agency last; charge-qualified first, then by name", () => {
    const g = grid({
      people: [
        person("Zed", { employmentType: "agency", role: "CNA" }),
        person("Cara", { role: "CNA" }),
        person("Lena", { role: "LPN" }),
        person("Bea"),
        person("Yan", { canBeCharge: true }),
        person("Ann"),
        person("Dee", { canBeCharge: true }),
        person("Amy", { employmentType: "agency" }),
      ],
    });
    expect(
      g.groups.map((x) => [x.label, ...x.rows.map((r) => r.person.id)]),
    ).toEqual([
      ["RN", "Dee", "Yan", "Ann", "Bea"],
      ["LVN", "Lena"],
      ["CNA", "Cara"],
      ["Agency", "Amy", "Zed"],
    ]);
  });

  it("keeps a role the app does not know, before agency, and drops empty groups", () => {
    const g = grid({
      people: [
        person("Tom", { role: "Tech" }),
        person("Amy", { employmentType: "agency" }),
      ],
    });
    expect(g.groups.map((x) => x.label)).toEqual(["Tech", "Agency"]);
  });
});

describe("a box", () => {
  const people = [person("Ann"), person("Bea")];

  it("holds D or N, and the star of the charge nurse", () => {
    const g = grid({
      people,
      shifts: [
        shift("d4", "2027-01-04", "day", [["Ann", { isChargeNurse: true }]]),
        shift("n4", "2027-01-04", "night", [["Bea"]]),
      ],
    });
    expect(cell(g, "Ann", "2027-01-04")).toMatchObject({
      label: "Ann Test, Mon, Jan 4: day shift, charge nurse",
      work: [{ letter: "D", charge: true }],
    });
    expect(cell(g, "Bea", "2027-01-04").work).toMatchObject([
      { letter: "N", charge: false },
    ]);
  });

  it("is blank when off, and L on approved leave", () => {
    const g = grid({
      people,
      leave: [
        { staffId: "Ann", startDate: "2026-12-30", endDate: "2027-01-02" },
      ],
    });
    expect(cell(g, "Ann", "2027-01-02")).toMatchObject({
      work: [],
      onLeave: true,
      label: "Ann Test, Sat, Jan 2: approved leave",
    });
    expect(cell(g, "Ann", "2027-01-03")).toMatchObject({
      work: [],
      onLeave: false,
    });
  });

  it("shows the shift, and says so, when somebody on leave is still on one", () => {
    const g = grid({
      people,
      shifts: [shift("d4", "2027-01-04", "day", [["Ann"]])],
      leave: [
        { staffId: "Ann", startDate: "2027-01-04", endDate: "2027-01-04" },
      ],
    });
    expect(cell(g, "Ann", "2027-01-04")).toMatchObject({
      work: [{ letter: "D" }],
      label: "Ann Test, Mon, Jan 4: day shift, also on approved leave",
    });
  });

  it("leaves out a shift the person no longer works", () => {
    const g = grid({
      people,
      shifts: [
        shift("d4", "2027-01-04", "day", [["Ann", { status: "cancelled" }]]),
      ],
    });
    expect(cell(g, "Ann", "2027-01-04").work).toEqual([]);
  });

  it("carries the flags about this person on this shift, the broken rule first", () => {
    const flag = (staffId: string | undefined, description: string) => ({
      shiftId: "d4",
      staffId,
      description,
    });
    const g = grid({
      people,
      shifts: [shift("d4", "2027-01-04", "day", [["Ann"], ["Bea"]])],
      ruleBroken: [flag("Ann", "Too little rest"), flag(undefined, "No RN")],
      fairnessFlags: [flag("Ann", "Day off"), flag("Bea", "Day off")],
    });
    expect(cell(g, "Ann", "2027-01-04").work[0]).toMatchObject({
      state: "ruleBroken",
      notes: ["Too little rest", "Day off"],
    });
    expect(cell(g, "Bea", "2027-01-04").work[0].state).toBe("fairnessFlag");
    expect(cell(g, "Bea", "2027-01-04").label).toContain("fairness flag");
  });
});

describe("the hours", () => {
  const people = [
    person("Ann", { scheduledHours: 132 }),
    person("Pat", { scheduledHours: 24, employmentType: "per_diem" }),
  ];
  const contract = [
    {
      staffId: "Ann",
      contractHours: 144,
      scheduledHours: 132,
      difference: -12,
    },
  ];

  const shifts = [shift("d4", "2027-01-04", "day", [["Ann"]])];

  it("are the page's own figures against contract", () => {
    const [ann, pat] = grid({ people, contract, shifts }).groups[0].rows;
    expect(ann.hours).toEqual({
      worked: 132,
      total: "132 of 144 h",
      off: "12 h under",
      offBy: 12,
      label: "132 of 144 contract hours, 12 h under",
    });
    expect(pat.hours).toEqual({
      worked: 24,
      total: "24 h",
      off: null,
      offBy: 0,
      label: "24 hours, no contract hours here",
    });
  });

  it("say nothing more at contract, and how far over above it", () => {
    const row = (difference: number) =>
      grid({
        shifts,
        people: [people[0]],
        contract: [{ ...contract[0], difference }],
      }).groups[0].rows[0].hours!.off;
    expect(row(0)).toBeNull();
    expect(row(4)).toBe("4 h over");
  });
});

describe("cover", () => {
  it("is filled of needed per day for the day and the night shift", () => {
    const g = grid({
      shifts: [
        shift("d4", "2027-01-04", "day", [["Ann"]]),
        shift("n4", "2027-01-04", "night", [["Bea"], ["Cy"]]),
      ],
    });
    expect(g.cover.map((r) => r.name)).toEqual(["Day", "Night"]);
    expect(g.cover[0].cells[3]).toMatchObject({
      text: "1/2",
      short: true,
      label:
        "Mon, Jan 4, day shift: 1 of 2 places filled, short 1 RN, no charge nurse",
    });
    expect(g.cover[0].cells[0]).toBeNull();
  });

  const full = [["Ann", { isChargeNurse: true }], ["Bea"]] as Parameters<
    typeof shift
  >[3];

  it("is marked by the same order of states as the By day boxes", () => {
    expect(coverOf(shift("a", "2027-01-04", "day", full), [])).toMatchObject({
      state: "fullyStaffed",
      short: false,
    });
    expect(
      coverOf(
        shift("a", "2027-01-04", "day", full, { coverage: coverage(0, 1) }),
        [],
      ),
    ).toMatchObject({ state: "extraStaff", text: "2/2", extra: 1 });
    // Full, but nobody in charge.
    expect(
      coverOf(shift("a", "2027-01-04", "day", [["Ann"], ["Bea"]]), []),
    ).toMatchObject({ state: "shortOrNoCharge", noCharge: true });
    expect(
      coverOf(shift("a", "2027-01-04", "day", full), ["Too many patients"]),
    ).toMatchObject({ state: "ruleBroken", notes: ["Too many patients"] });
  });
});

describe("the words beside a name", () => {
  it("are the Staff page's, for people without contract hours here", () => {
    const note = (over: Partial<NurseGridPerson>) =>
      grid({ people: [person("Pat", over)] }).groups[0].rows[0].note;
    expect(note({})).toBeNull();
    expect(note({ employmentType: "part_time" })).toBeNull();
    expect(note({ employmentType: "per_diem" })).toBe("Per Diem");
    expect(note({ employmentType: "float" })).toBe("Float");
    expect(note({ fromUnit: "ICU" })).toBe("from ICU");
    expect(note({ employmentType: "per_diem", fromUnit: "ICU" })).toBe(
      "Per Diem, from ICU",
    );
    // The group already says agency; the role is what it does not say.
    expect(note({ employmentType: "agency", role: "LPN" })).toBe("LVN");
  });
});

describe("what is short, in words", () => {
  it("is listed by day, the day shift first, and nothing when all is covered", () => {
    const full = [["Ann", { isChargeNurse: true }], ["Bea"]] as Parameters<
      typeof shift
    >[3];
    const g = grid({
      shifts: [
        shift("n5", "2027-01-05", "night", [["Ann"], ["Bea"]]),
        shift("n4", "2027-01-04", "night", full),
        shift("d5", "2027-01-05", "day", [["Cy", { isChargeNurse: true }]]),
        shift("d4", "2027-01-04", "day", full),
      ],
      ruleBroken: [
        { shiftId: "d4", description: "7 patients per nurse" },
        { shiftId: "d5", description: "Has 1 RN of 2" },
      ],
    });
    expect(g.gaps.map((x) => [x.shift.id, x.text])).toEqual([
      ["d4", "Mon, Jan 4, day: 7 patients per nurse"],
      ["d5", "Tue, Jan 5, day: short 1 RN"],
      ["n5", "Tue, Jan 5, night: no charge nurse"],
    ]);
    expect(
      grid({ shifts: [shift("d4", "2027-01-04", "day", full)] }).gaps,
    ).toEqual([]);
  });
});

describe("a schedule with nothing generated", () => {
  it("has names, blank days and leave, but no cover, hours or gaps", () => {
    const g = grid({
      people: [person("Ann")],
      shifts: [shift("d4", "2027-01-04", "day")],
      contract: [
        {
          staffId: "Ann",
          contractHours: 144,
          scheduledHours: 0,
          difference: -144,
        },
      ],
      leave: [
        { staffId: "Ann", startDate: "2027-01-05", endDate: "2027-01-05" },
      ],
    });
    expect(g.isEmpty).toBe(true);
    expect(g.cover).toEqual([]);
    expect(g.gaps).toEqual([]);
    expect(g.groups[0].rows[0].hours).toBeNull();
    expect(cell(g, "Ann", "2027-01-05").onLeave).toBe(true);
  });
});
