/** Which earlier schedule is the record for a unit on a date (1.34.0). */
import { describe, expect, it } from "vitest";
import {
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

  it("drafts created in the same second are settled by id", () => {
    const a = sched({ id: "a" });
    const b = sched({ id: "b" });
    expect(record([a, b])).toBe("b");
    expect(record([b, a])).toBe("b");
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
});
