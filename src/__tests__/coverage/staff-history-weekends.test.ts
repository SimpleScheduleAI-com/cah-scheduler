/**
 * countWeekendsInSchedulePeriod counts distinct WEEKENDS (a Saturday and the
 * Sunday after it are one weekend), not weekend shifts, and can leave out the
 * weekend that holds the shift being covered. The database is mocked: the
 * query returns the nurse's working assignments in the period, and the
 * function does the weekend arithmetic.
 */
import { onlySchedule } from "@/__tests__/helpers/place-data";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGet = vi.hoisted(() => vi.fn());
const mockAll = vi.hoisted(() => vi.fn());

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  ne: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  inArray: vi.fn(),
}));

vi.mock("@/db/schema", () => ({
  schedule: { id: "sc$id", startDate: "sc$start", endDate: "sc$end" },
  assignment: {
    staffId: "a$staffId",
    shiftId: "a$shiftId",
    status: "a$status",
  },
  shift: { id: "sh$id", date: "sh$date" },
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const chain: any = {};
chain.get = mockGet;
chain.all = mockAll;
chain.where = () => chain;
chain.innerJoin = () => chain;
chain.from = () => chain;

vi.mock("@/db", () => ({ db: { select: () => chain } }));

import { countWeekendsInSchedulePeriod } from "@/lib/coverage/staff-history";

function setup(dates: string[]) {
  mockGet.mockReturnValueOnce({
    startDate: "2026-02-01",
    endDate: "2026-03-31",
  });
  mockAll.mockReturnValueOnce(
    dates.map((date) => ({ date, scheduleId: "sched" })),
  );
}

describe("countWeekendsInSchedulePeriod", () => {
  beforeEach(() => vi.clearAllMocks());

  it("counts a Saturday and the Sunday after it as one weekend", () => {
    setup(["2026-03-07", "2026-03-08"]); // Sat + Sun
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "sched",
        undefined,
        onlySchedule("sched"),
      ),
    ).toBe(1);
  });

  it("counts two different weekends as two", () => {
    setup(["2026-03-07", "2026-03-08", "2026-03-14"]);
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "sched",
        undefined,
        onlySchedule("sched"),
      ),
    ).toBe(2);
  });

  it("does not count weekdays", () => {
    setup(["2026-03-09", "2026-03-10", "2026-03-11"]);
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "sched",
        undefined,
        onlySchedule("sched"),
      ),
    ).toBe(0);
  });

  it("a Sunday alone is one weekend", () => {
    setup(["2026-03-08"]);
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "sched",
        undefined,
        onlySchedule("sched"),
      ),
    ).toBe(1);
  });

  it("leaves out the weekend containing excludeShiftDate (a Sunday)", () => {
    setup(["2026-03-07", "2026-03-14"]); // Sat 03-07, Sat 03-14
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "sched",
        "2026-03-08",
        onlySchedule("sched"),
      ),
    ).toBe(1);
  });

  it("an excludeShiftDate on a weekday removes nothing", () => {
    setup(["2026-03-07", "2026-03-14"]);
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "sched",
        "2026-03-10",
        onlySchedule("sched"),
      ),
    ).toBe(2);
  });

  it("returns 0 when the schedule is not found", () => {
    mockGet.mockReturnValueOnce(undefined);
    expect(
      countWeekendsInSchedulePeriod(
        "s1",
        "missing",
        undefined,
        onlySchedule("sched"),
      ),
    ).toBe(0);
  });
});
