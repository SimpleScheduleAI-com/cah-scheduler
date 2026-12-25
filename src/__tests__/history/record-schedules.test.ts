/** Which earlier schedule is the record for a unit on a date (1.34.0). */
import { describe, expect, it } from "vitest";
import {
  datesNotCounted,
  draftsPassedOver,
  notCountedLine,
  realWorkSeenFrom,
  recordScheduleFor,
  type HistorySchedule,
} from "@/lib/history/record-schedules";

const sched = (over: Partial<HistorySchedule>): HistorySchedule => ({
  id: "s",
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
const record = (
  schedules: HistorySchedule[],
  date = "2027-01-16",
  excludeId?: string,
) => recordScheduleFor(schedules, "Med-Surg", date, excludeId)?.id ?? null;

describe("recordScheduleFor", () => {
  const posted = sched({
    id: "posted",
    status: "published",
    publishedAt: "2026-12-20T10:00:00.000Z",
  });

  it("a posted schedule is the record over a newer draft", () => {
    const newer = sched({ id: "draft", createdAt: "2027-01-02 08:00:00" });
    expect(record([posted, newer])).toBe("posted");
    expect(record([newer, posted])).toBe("posted");
  });

  it("of two posted schedules the one posted most recently wins", () => {
    const later = sched({
      id: "later",
      status: "archived",
      publishedAt: "2026-12-28T10:00:00.000Z",
    });
    expect(record([posted, later])).toBe("later");
    expect(record([later, posted])).toBe("later");
  });

  it("an archived schedule with a posting date counts as posted", () => {
    const ran = sched({
      id: "ran",
      status: "archived",
      publishedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(record([ran, sched({ id: "draft" })])).toBe("ran");
  });

  it("an archived schedule with no posting date is never the record", () => {
    expect(record([sched({ status: "archived" })])).toBeNull();
  });

  it("with no posted schedule the newest draft wins", () => {
    const older = sched({ id: "z", createdAt: "2026-12-01 08:00:00" });
    const newer = sched({ id: "a", createdAt: "2026-12-05 08:00:00" });
    expect(record([older, newer])).toBe("a");
    expect(record([newer, older])).toBe("a");
  });

  // By name since 1.40.0: ids are random, so after another import the same data
  // could have counted the other draft.
  it("drafts created in the same second are settled by name, then by id", () => {
    const a = sched({ id: "z", name: "January" });
    const b = sched({ id: "y", name: "January, second try" });
    expect(record([a, b])).toBe("y");
    expect(record([b, a])).toBe("y");
    const c = sched({ id: "a" });
    const d = sched({ id: "b" });
    expect(record([c, d])).toBe("b");
    expect(record([d, c])).toBe("b");
  });

  it("a schedule of another unit is not the record", () => {
    expect(record([sched({ unit: "ICU" })])).toBeNull();
  });

  it("a schedule that does not cover the date is not the record", () => {
    expect(record([sched({})], "2027-02-01")).toBeNull();
    expect(record([sched({})], "2027-01-03")).toBeNull();
    expect(record([sched({})], "2027-01-31")).toBe("s");
  });

  it("the schedule being built is never the record", () => {
    expect(record([sched({ id: "me" })], "2027-01-16", "me")).toBeNull();
  });

  it("a draft is the record on the dates a posted schedule does not cover", () => {
    const half = { ...posted, endDate: "2027-01-17" };
    const draft = sched({ id: "draft" });
    expect(record([half, draft], "2027-01-16")).toBe("posted");
    expect(record([half, draft], "2027-01-24")).toBe("draft");
  });

  it("a draft nobody works in is never the record; a posted one still is (1.34.1)", () => {
    const empty = sched({
      id: "z-empty",
      createdAt: "2027-01-02 08:00:00",
      hasWork: false,
    });
    expect(record([sched({ id: "full" }), empty])).toBe("full");
    expect(record([empty])).toBeNull();
    expect(record([sched({ id: "full" }), { ...posted, hasWork: false }])).toBe(
      "posted",
    );
  });
});

describe("realWorkSeenFrom", () => {
  const first = sched({ id: "first" });
  const second = sched({ id: "second", createdAt: "2026-12-05 08:00:00" });
  const icu = sched({ id: "icu", unit: "ICU" });
  const feb = sched({
    id: "feb",
    startDate: "2027-02-01",
    endDate: "2027-02-28",
  });
  const all = [first, second, icu, feb];
  const on = (scheduleId: string, date = "2027-01-16") => ({
    scheduleId,
    date,
  });

  it("from another schedule only the record counts, and another unit's in full", () => {
    const real = realWorkSeenFrom(all, feb);
    expect(real.counts(on("second"))).toBe(true);
    expect(real.counts(on("first"))).toBe(false);
    expect(real.counts(on("icu"))).toBe(true);
    expect(real.schedulesOn("2027-01-16")).toEqual(["second", "icu", "feb"]);
  });

  it("the schedule being worked on counts its own shifts, and no other of its unit counts on its dates", () => {
    const real = realWorkSeenFrom(all, first);
    expect(real.counts(on("first"))).toBe(true);
    expect(real.counts(on("second"))).toBe(false);
    expect(real.counts(on("icu"))).toBe(true);
    expect(real.counts(on("feb", "2027-02-02"))).toBe(true);
  });

  it("an archived draft never counts, except for itself", () => {
    const gone = { ...second, status: "archived" as const };
    expect(realWorkSeenFrom([first, gone], feb).counts(on("second"))).toBe(
      false,
    );
    expect(realWorkSeenFrom([first, gone], gone).counts(on("second"))).toBe(
      true,
    );
  });

  it("without a schedule being worked on, the record decides everywhere", () => {
    const real = realWorkSeenFrom(all);
    expect(real.schedulesOn("2027-01-16")).toEqual(["second", "icu"]);
    expect(real.counts(on("unknown"))).toBe(false);
  });
});

describe("draftsPassedOver", () => {
  it("names the earlier drafts that count on no date before the new schedule, and why", () => {
    const target = { id: "feb", startDate: "2027-02-01" };
    const old = sched({ id: "old", name: "First try" });
    const kept = sched({ id: "new", createdAt: "2026-12-05 08:00:00" });
    const empty = sched({ id: "e", name: "Copy", hasWork: false });
    const over = (all: HistorySchedule[]) =>
      draftsPassedOver(all, target, "2026-08-17");
    expect(over([kept])).toBeNull();
    expect(over([old, kept, empty, { ...old, status: "archived" }])).toBe(
      "Not counted: Copy, Med-Surg (nobody is scheduled in it); First try, Med-Surg (replaced)",
    );
  });
});

describe("notCountedLine", () => {
  const draft = sched({ id: "a" });
  const newer = sched({ id: "b", createdAt: "2026-12-05 08:00:00" });
  const line = (all: HistorySchedule[], s = draft) => notCountedLine(all, s);

  it("says nothing when it counts; an empty draft says so and replaces nothing", () => {
    expect(line([draft])).toBeNull();
    expect(line([draft, newer], newer)).toBeNull();
    const empty = { ...draft, hasWork: false };
    expect(line([empty, newer], empty)).toBe(
      "Not counted for cover or history: nobody is scheduled in it yet.",
    );
    expect(line([draft, { ...newer, hasWork: false }])).toBeNull();
  });

  it("names a newer draft, a published schedule, and archiving", () => {
    expect(line([draft, newer])).toBe(
      "Not counted for cover or history: a newer draft covers these dates.",
    );
    expect(
      line([draft, { ...newer, status: "published", publishedAt: "2026" }]),
    ).toBe(
      "Not counted for cover or history: a published schedule covers these dates.",
    );
    const gone = { ...draft, status: "archived" as const };
    expect(line([gone], gone)).toBe(
      "Not counted for cover or history: archived without being published.",
    );
  });

  it("a partly overlapping draft says which dates", () => {
    const part = { ...newer, startDate: "2027-01-25", endDate: "2027-02-07" };
    expect(datesNotCounted([draft, part], draft)).toEqual([
      { from: "2027-01-25", to: "2027-01-31", why: "newer draft" },
    ]);
    expect(line([draft, part])).toBe(
      "Not counted for cover or history: a newer draft covers Jan 25 to Jan 31.",
    );
  });
});
