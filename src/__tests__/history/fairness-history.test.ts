/** The record of earlier weekends, per nurse (1.34.0). 1 February 2027 is a Monday. */
import { describe, expect, it } from "vitest";
import {
  buildFairnessHistory,
  incomingRun,
  schedulesReadOf,
  type HistoryRow,
  type HistoryStaff,
} from "@/lib/history/fairness-history";
import type { HistorySchedule } from "@/lib/history/record-schedules";

const TARGET = { id: "T", unit: "Med-Surg", startDate: "2027-02-01" };

const sched = (over: Partial<HistorySchedule>): HistorySchedule => ({
  id: "jan",
  name: "January",
  unit: "Med-Surg",
  startDate: "2027-01-04",
  endDate: "2027-01-31",
  status: "draft",
  publishedAt: null,
  createdAt: "2026-12-01 08:00:00",
  hasWork: true,
  ...over,
});
/** A schedule covering the whole look-back, so a date alone decides. */
const LONG = sched({ id: "long", startDate: "2026-07-01" });

const row = (
  date: string,
  scheduleId = "jan",
  over: Partial<HistoryRow> = {},
): HistoryRow => ({
  staffId: "n",
  date,
  scheduleId,
  unit: "Med-Surg",
  ...over,
});
const nurse = (over: Partial<HistoryStaff> = {}): HistoryStaff => ({
  id: "n",
  employmentType: "full_time",
  homeUnit: "Med-Surg",
  crossTrainedUnits: [],
  isActive: true,
  weekendExempt: false,
  hireDate: "2020-01-01",
  ...over,
});
const weekendsOf = (h: ReturnType<typeof buildFairnessHistory>, id = "n") =>
  [...(h.earlierWeekends.get(id) ?? [])].sort();
const availableOf = (h: ReturnType<typeof buildFairnessHistory>, id = "n") =>
  h.available.has(id) ? [...h.available.get(id)!].sort() : null;

describe("the earlier weekends of the record", () => {
  it("collects a nurse's weekends, Saturday and Sunday as one", () => {
    const h = buildFairnessHistory(
      TARGET,
      [sched({})],
      [
        row("2027-01-23"),
        row("2027-01-24"),
        row("2027-01-31"),
        row("2027-01-27"),
      ],
    );
    expect(weekendsOf(h)).toEqual(["2027-01-23", "2027-01-30"]);
  });

  it("reads 26 weekends back and no further, whatever day the schedule starts", () => {
    const every: HistoryRow[] = [];
    for (let i = 0; i < 260; i++)
      every.push(
        row(
          new Date(Date.UTC(2027, 1, 8 - i)).toISOString().slice(0, 10),
          "long",
        ),
      );
    for (let day = 1; day <= 7; day++) {
      const startDate = `2027-02-0${day}`;
      const h = buildFairnessHistory(
        { ...TARGET, startDate },
        [{ ...LONG, startDate: "2026-01-01", endDate: "2027-12-31" }],
        every,
      );
      expect(weekendsOf(h), startDate).toHaveLength(26);
    }
    const h = buildFairnessHistory(
      TARGET,
      [LONG],
      [row("2026-08-01", "long"), row("2026-08-08", "long")],
    );
    expect(h.from).toBe("2026-08-03");
    expect(weekendsOf(h)).toEqual(["2026-08-08"]);
  });

  it("leaves out the rows of a schedule that is not the record", () => {
    const newer = sched({ id: "newer", createdAt: "2026-12-05 08:00:00" });
    const h = buildFairnessHistory(
      TARGET,
      [sched({}), newer],
      [row("2027-01-16", "jan"), row("2027-01-23", "newer")],
    );
    expect(weekendsOf(h)).toEqual(["2027-01-23"]);
  });

  it("posted wins over a newer draft of the same dates", () => {
    const posted = sched({
      status: "published",
      publishedAt: "2026-12-20T10:00:00Z",
    });
    const draft = sched({ id: "draft", createdAt: "2027-01-02 08:00:00" });
    const h = buildFairnessHistory(
      TARGET,
      [posted, draft],
      [row("2027-01-16", "jan"), row("2027-01-23", "draft")],
    );
    expect(weekendsOf(h)).toEqual(["2027-01-16"]);
    expect(schedulesReadOf(h)).toEqual([
      { name: "January", unit: "Med-Surg", posted: true },
    ]);
  });

  it("an archived schedule never posted is ignored; one that was withdrawn (no posting date) too", () => {
    const h = buildFairnessHistory(
      TARGET,
      [sched({ status: "archived" })],
      [row("2027-01-23")],
    );
    expect(weekendsOf(h)).toEqual([]);
    expect(h.schedulesRead).toEqual([]);
  });

  it("counts a weekend worked in another unit's schedule", () => {
    const icu = sched({ id: "icu", unit: "ICU", name: "ICU January" });
    const h = buildFairnessHistory(
      TARGET,
      [sched({}), icu],
      [row("2027-01-23"), row("2027-01-30", "icu", { unit: "ICU" })],
    );
    expect(weekendsOf(h)).toEqual(["2027-01-23", "2027-01-30"]);
  });

  it("never reads the schedule itself, nor a day on or after its start", () => {
    const self = sched({ id: "T", startDate: "2027-01-04" });
    const feb = sched({
      id: "feb",
      startDate: "2027-02-01",
      endDate: "2027-02-28",
    });
    const h = buildFairnessHistory(
      TARGET,
      [self, feb],
      [row("2027-01-23", "T"), row("2027-02-06", "feb")],
    );
    expect(weekendsOf(h)).toEqual([]);
    expect(h.schedulesRead).toEqual([]);
  });

  it("with no earlier schedule the record is empty", () => {
    const h = buildFairnessHistory(TARGET, [], [], [nurse()]);
    expect(h.earlierWeekends.size).toBe(0);
    expect(h.schedulesRead).toEqual([]);
    expect(availableOf(h)).toEqual([]);
  });

  it("lists the schedules read in date order, and not one that is the record on no date", () => {
    const h = buildFairnessHistory(
      TARGET,
      [
        sched({}),
        sched({
          id: "old",
          name: "Old draft",
          createdAt: "2026-11-01 08:00:00",
        }),
        sched({
          id: "dec",
          name: "December",
          startDate: "2026-12-01",
          endDate: "2027-01-03",
        }),
        sched({
          id: "spring",
          name: "Spring 2026",
          startDate: "2026-03-01",
          endDate: "2026-04-30",
        }),
      ],
      [],
    );
    expect(h.schedulesRead.map((s) => s.name)).toEqual(["December", "January"]);
  });
});

describe("the weekends she could have worked", () => {
  const JAN = ["2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"];
  const build = (
    staff: HistoryStaff,
    rows: HistoryRow[] = [],
    leaves: { staffId: string; startDate: string; endDate: string }[] = [],
    schedules = [sched({})],
  ) => buildFairnessHistory(TARGET, schedules, rows, [staff], leaves);

  it("every weekend with a record in her unit", () => {
    expect(availableOf(build(nurse()))).toEqual(JAN);
  });

  it("not a weekend with approved leave on either day, unless she worked it", () => {
    const leave = [
      { staffId: "n", startDate: "2027-01-17", endDate: "2027-01-19" },
      { staffId: "n", startDate: "2027-01-30", endDate: "2027-01-30" },
    ];
    expect(availableOf(build(nurse(), [], leave))).toEqual([JAN[0], JAN[2]]);
    expect(availableOf(build(nurse(), [row("2027-01-16")], leave))).toEqual([
      JAN[0],
      JAN[1],
      JAN[2],
    ]);
  });

  it("not a weekend with a day before her hire date", () => {
    expect(availableOf(build(nurse({ hireDate: "2027-01-16" })))).toEqual(
      JAN.slice(1),
    );
    expect(availableOf(build(nurse({ hireDate: "2027-01-17" })))).toEqual(
      JAN.slice(2),
    );
  });

  it("a weekend whose only record is a unit she cannot work does not count; a cross-trained unit's does", () => {
    const icuOnly = [sched({ id: "icu", unit: "ICU" })];
    expect(availableOf(build(nurse(), [], [], icuOnly))).toEqual([]);
    expect(
      availableOf(
        build(nurse({ crossTrainedUnits: ["ICU"] }), [], [], icuOnly),
      ),
    ).toEqual(JAN);
  });

  it("covers active regular nurses who may work the unit, not weekend-exempt", () => {
    for (const over of [
      { employmentType: "per_diem" },
      { employmentType: "agency" },
      { weekendExempt: true },
      { isActive: false },
      { homeUnit: "ICU" },
    ] as Partial<HistoryStaff>[])
      expect(availableOf(build(nurse(over))), JSON.stringify(over)).toBeNull();
    expect(
      availableOf(
        build(
          nurse({
            employmentType: "float",
            homeUnit: null,
            crossTrainedUnits: ["Med-Surg"],
          }),
        ),
      ),
    ).toEqual(JAN);
  });
});

describe("the run she arrives with", () => {
  const run = (before: string, ...worked: string[]) =>
    [
      ...incomingRun(
        { before, earlierWeekends: new Map([["n", new Set(worked)]]) },
        "n",
      ),
    ].sort();

  it("is the weekends in a row ending at the last one before the start", () => {
    expect(run("2027-02-01", "2027-01-09", "2027-01-23", "2027-01-30")).toEqual(
      ["2027-01-23", "2027-01-30"],
    );
  });

  it("a weekend off just before the start ends it", () => {
    expect(run("2027-02-01", "2027-01-16", "2027-01-23")).toEqual([]);
  });

  it("goes across a year end", () => {
    expect(run("2027-01-04", "2026-12-19", "2026-12-26", "2027-01-02")).toEqual(
      ["2026-12-19", "2026-12-26", "2027-01-02"],
    );
  });

  it("a start on a Sunday: the Saturday before is part of the split weekend", () => {
    const sunday = "2027-01-31";
    expect(run(sunday, "2027-01-23", "2027-01-30")).toEqual([
      "2027-01-23",
      "2027-01-30",
    ]);
    // She did not work the Saturday; her Sunday would still join the weekend before.
    expect(run(sunday, "2027-01-16", "2027-01-23")).toEqual([
      "2027-01-16",
      "2027-01-23",
    ]);
  });

  it("a start on a Saturday: the last weekend is a week before", () => {
    expect(run("2027-02-06", "2027-01-23", "2027-01-30")).toEqual([
      "2027-01-23",
      "2027-01-30",
    ]);
  });

  it("without a record, or for a nurse not in it, it is empty", () => {
    expect(incomingRun(undefined, "n")).toEqual([]);
    expect(run("2027-02-01")).toEqual([]);
  });
});
