/**
 * Tests for getEscalationOptions — specifically the new candidate fields
 * added in v1.4.34:
 *   - weekendsThisPeriod
 *   - consecutiveDaysBeforeShift
 *   - OT text removed from reasons[]
 *
 * Strategy:
 *  - Mock @/db with a fluent chain mock (every .from()/.innerJoin()/.where()
 *    returns the same chain so any query shape resolves to mockGet / mockAll)
 *  - Queue up return values in the order the function calls them
 *  - Assert only on the new/changed fields
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Hoisted mocks ─────────────────────────────────────────────────────────

const mockGet = vi.hoisted(() => vi.fn());
const mockAll = vi.hoisted(() => vi.fn());
// The unit table: a read of it returns the hospital's unit names directly, so
// it does not consume the sequence queued in mockAll (Unit Qualification
// resolves a nurse's stored units against these names).
const unitTableMock = vi.hoisted(() => ({ name: "u$name" }));

// ─── Module mocks ──────────────────────────────────────────────────────────

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  ne: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  isNotNull: vi.fn(),
}));

// The shared scoring module's countRecentPickups touches the DB with its own
// queries — stub it so this test's sequence-primed .all() mock stays aligned
// with getEscalationOptions' own query order. The adjustment math itself has
// dedicated tests in src/__tests__/coverage/scoring.test.ts.
vi.mock("@/lib/coverage/scoring", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/coverage/scoring")>();
  return { ...actual, countRecentPickups: () => 0 };
});

vi.mock("@/db/schema", () => ({
  unit: unitTableMock,
  staff: {
    id: "s$id",
    role: "s$role",
    icuCompetencyLevel: "s$level",
    isChargeNurseQualified: "s$charge",
    reliabilityRating: "s$rel",
    isActive: "s$active",
    employmentType: "s$empType",
    firstName: "s$first",
    lastName: "s$last",
  },
  callout: {
    id: "c$id",
    replacementStaffId: "c$repl",
    resolvedAt: "c$resolved",
  },
  openShift: {
    id: "os$id",
    filledByStaffId: "os$filledBy",
    filledAt: "os$filledAt",
  },
  prnAvailability: {
    id: "prn$id",
    staffId: "prn$staffId",
    availableDates: "prn$dates",
  },
  staffLeave: {
    staffId: "sl$staffId",
    status: "sl$status",
    startDate: "sl$start",
    endDate: "sl$end",
  },
  assignment: {
    id: "a$id",
    staffId: "a$staffId",
    status: "a$status",
    shiftId: "a$shiftId",
    isChargeNurse: "a$charge",
  },
  shift: {
    id: "sh$id",
    date: "sh$date",
    scheduleId: "sh$scheduleId",
    shiftDefinitionId: "sh$shiftDefId",
  },
  shiftDefinition: {
    id: "sd$id",
    startTime: "sd$startTime",
    endTime: "sd$endTime",
    durationHours: "sd$duration",
    shiftType: "sd$type",
    unit: "sd$unit",
  },
  schedule: {
    id: "sched$id",
    startDate: "sched$startDate",
    endDate: "sched$endDate",
  },
}));

/**
 * Fluent chain mock.
 * Every .from() / .innerJoin() / .where() / .select() returns the same object
 * so any Drizzle query shape can resolve to mockGet / mockAll regardless of
 * how many joins or which table is queried.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const chain: any = {};
chain.get = mockGet;
let fromTable: unknown;
chain.all = () => (fromTable === unitTableMock ? [{ name: "ICU" }] : mockAll());
chain.where = () => chain;
chain.innerJoin = () => chain;
chain.from = (table: unknown) => {
  fromTable = table;
  return chain;
};

vi.mock("@/db", () => ({ db: { select: () => chain } }));

// ─── SUT (imported after mocks) ────────────────────────────────────────────

import { getEscalationOptions, weekBounds } from "@/lib/callout/escalation";

// ─── Constants ─────────────────────────────────────────────────────────────

const SHIFT_ID = "shift-001";
const CALLED_OUT_ID = "staff-called-001";
const CANDIDATE_ID = "staff-cand-001";
const SCHED_ID = "sched-001";

// ─── Factory helpers ───────────────────────────────────────────────────────

function makeCandidate(overrides: Record<string, unknown> = {}) {
  return {
    id: CANDIDATE_ID,
    firstName: "Jane",
    lastName: "Doe",
    role: "RN",
    employmentType: "full_time",
    icuCompetencyLevel: 3,
    isChargeNurseQualified: false,
    reliabilityRating: 3,
    isActive: true,
    homeUnit: "ICU",
    ...overrides,
  };
}

function makeShiftRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SHIFT_ID,
    date: "2026-03-10", // Tuesday
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    shiftType: "day",
    unit: "ICU",
    scheduleId: SCHED_ID,
    ...overrides,
  };
}

/**
 * Queue up .get() and .all() return values in the exact order
 * getEscalationOptions + its helpers call them.
 *
 * .get() call order (for 1 candidate):
 *   1. shiftRow
 *   2. calledOut (called-out staff role/level)
 *   3. calledOutAssignment (isChargeNurse)
 *   4. sched (schedule period bounds — used by countWeekendsInSchedulePeriod)
 *   5+. hasShift for each consecutive day before shift (countConsecutiveDaysBefore)
 *       until the first undefined (which breaks the loop)
 *
 * .all() call order (for 1 candidate):
 *   1. allStaff
 *   2. existingAssignments
 *   3. nearbyRaw  (D-1 to D+1 assignments — availability + rest check)
 *   4. weeklyRaw  (weekly hours for OT)
 *   5. activeLeaves
 *   6. weekendRows (only if sched returned a valid object)
 */
function setupQueues({
  shiftRow = makeShiftRow(),
  calledOut = { role: "RN", icuCompetencyLevel: 3 },
  calledOutAssignment = { isChargeNurse: false },
  candidates = [makeCandidate()],
  sched = { startDate: "2026-02-01", endDate: "2026-03-31" } as
    Record<string, unknown> | undefined,
  weekendRows = [] as Array<{ date: string }>,
  consecutiveDays = 0, // number of days BEFORE the shift that have assignments
  hoursThisWeek = 0,
  prnRows = [] as Array<Record<string, unknown>>,
}: {
  shiftRow?: Record<string, unknown>;
  calledOut?: Record<string, unknown>;
  calledOutAssignment?: Record<string, unknown>;
  candidates?: Record<string, unknown>[];
  sched?: Record<string, unknown> | undefined;
  weekendRows?: Array<{ date: string }>;
  consecutiveDays?: number;
  hoursThisWeek?: number;
  prnRows?: Array<Record<string, unknown>>;
} = {}) {
  // Build weeklyRaw entries with the right staffId so the Map lookup works
  const weeklyRaw =
    hoursThisWeek > 0
      ? candidates.map((c) => ({
          staffId: c.id,
          status: "active",
          durationHours: hoursThisWeek,
        }))
      : [];

  // --- .get() sequence ---
  mockGet
    .mockReturnValueOnce(shiftRow) // 1. shiftRow
    .mockReturnValueOnce(calledOut) // 2. calledOut
    .mockReturnValueOnce(calledOutAssignment); // 3. calledOutAssignment

  // Per candidate, in call order: schedule bounds (countWeekendsInSchedulePeriod),
  // then the consecutive-day checks (countConsecutiveDaysBefore): .get() is
  // truthy consecutiveDays times, then once undefined (= break).
  for (let i = 0; i < candidates.length; i++) {
    mockGet.mockReturnValueOnce(sched);
    for (let d = 0; d < consecutiveDays; d++) {
      mockGet.mockReturnValueOnce({ id: `assign-d${d}` }); // has shift on day-(d+1)
    }
    mockGet.mockReturnValueOnce(undefined); // no shift on day-(consecutiveDays+1) → break
  }

  // --- .all() sequence ---
  mockAll
    .mockReturnValueOnce(candidates) // 1. allStaff
    .mockReturnValueOnce([]) // 2. existingAssignments
    .mockReturnValueOnce([]) // 3. nearbyRaw (D-1/D/D+1)
    .mockReturnValueOnce(weeklyRaw) // 4. weeklyRaw
    .mockReturnValueOnce([]) // 5. activeLeaves
    .mockReturnValueOnce([]); // 6. prnAvailability rows (PRN gap fix)

  // countWeekendsInSchedulePeriod weekend rows — only called if sched is truthy
  if (sched) {
    for (let i = 0; i < candidates.length; i++) {
      mockAll.mockReturnValueOnce(weekendRows); // 6 (per candidate). weekend assignment rows
    }
  }
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe("weekBounds — Monday–Sunday week (must match scheduler getWeekStart + find-candidates)", () => {
  // Regression for the callout weekly-hours undercount: a Sunday-based week
  // (Sun–Sat) ended Saturday and pushed the trailing Sunday shift into the next
  // week, so a nurse working Mon+Wed+Sun (36h) showed as 24h in the callout panel.
  it("includes the trailing Sunday for a Friday callout shift", () => {
    // Callout on Fri 2026-06-26 → week must be Mon 06-22 … Sun 06-28.
    expect(weekBounds("2026-06-26")).toEqual({
      weekStart: "2026-06-22",
      weekEnd: "2026-06-28",
    });
  });

  it("keeps a Sunday in its own Mon–Sun week, not the next", () => {
    expect(weekBounds("2026-06-28")).toEqual({
      weekStart: "2026-06-22",
      weekEnd: "2026-06-28",
    });
  });

  it("maps a Monday to itself as the week start", () => {
    expect(weekBounds("2026-06-22")).toEqual({
      weekStart: "2026-06-22",
      weekEnd: "2026-06-28",
    });
  });
});

describe("getEscalationOptions — weekendsThisPeriod", () => {
  beforeEach(() => vi.clearAllMocks());

  it("includes weekendsThisPeriod on every candidate", () => {
    setupQueues({ weekendRows: [] });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result.length).toBeGreaterThan(0);
    expect(typeof result[0].weekendsThisPeriod).toBe("number");
  });

  it("counts a Saturday and its Sunday as one weekend; weekdays are not weekends", () => {
    // 2026-03-07 is Saturday, 2026-03-08 is Sunday, 2026-03-09 is Monday
    setupQueues({
      weekendRows: [
        { date: "2026-03-07" }, // Saturday ✓
        { date: "2026-03-08" }, // Sunday ✓
        { date: "2026-03-09" }, // Monday — should NOT count
      ],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].weekendsThisPeriod).toBe(1);
  });

  it("returns 0 when no weekend assignments in the period", () => {
    setupQueues({ weekendRows: [] });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].weekendsThisPeriod).toBe(0);
  });

  it("returns 0 when schedule record is not found", () => {
    setupQueues({ sched: undefined });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].weekendsThisPeriod).toBe(0);
  });

  it("counts distinct weekends when many weekend assignments exist", () => {
    setupQueues({
      weekendRows: [
        { date: "2026-02-07" }, // Saturday (weekend 1)
        { date: "2026-02-08" }, // Sunday (same weekend)
        { date: "2026-02-14" }, // Saturday (weekend 2)
        { date: "2026-02-21" }, // Saturday (weekend 3)
      ],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].weekendsThisPeriod).toBe(3);
  });
});

describe("getEscalationOptions — consecutiveDaysBeforeShift", () => {
  beforeEach(() => vi.clearAllMocks());

  it("includes consecutiveDaysBeforeShift on every candidate", () => {
    setupQueues({ consecutiveDays: 0 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result.length).toBeGreaterThan(0);
    expect(typeof result[0].consecutiveDaysBeforeShift).toBe("number");
  });

  it("returns 0 when no assignment the day before the shift", () => {
    setupQueues({ consecutiveDays: 0 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].consecutiveDaysBeforeShift).toBe(0);
  });

  it("counts 2 consecutive days correctly", () => {
    setupQueues({ consecutiveDays: 2 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].consecutiveDaysBeforeShift).toBe(2);
  });

  it("counts 4 consecutive days correctly", () => {
    setupQueues({ consecutiveDays: 4 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].consecutiveDaysBeforeShift).toBe(4);
  });

  it("stops counting at the first gap (does not wrap)", () => {
    // 3 consecutive days → function should stop at 3
    setupQueues({ consecutiveDays: 3 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].consecutiveDaysBeforeShift).toBe(3);
  });
});

describe("getEscalationOptions — reasons[] does not contain OT text", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not include overtime text in reasons for an overtime (full_time) candidate", () => {
    // 32h already scheduled + 12h shift = 44h → OT
    setupQueues({ hoursThisWeek: 32 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result.length).toBeGreaterThan(0);

    const candidate = result[0];
    expect(candidate.wouldBeOvertime).toBe(true);

    const reasonsText = candidate.reasons.join(" ").toLowerCase();
    expect(reasonsText).not.toContain("overtime");
    expect(reasonsText).not.toContain("extra shift");
    expect(reasonsText).not.toContain("1.5");
  });

  it("still sets wouldBeOvertime=true flag on OT candidates", () => {
    setupQueues({ hoursThisWeek: 32 });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].wouldBeOvertime).toBe(true);
  });

  it("does not include overtime text when candidate would NOT be OT", () => {
    setupQueues({ hoursThisWeek: 20 }); // 20 + 12 = 32 — not OT

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result[0].wouldBeOvertime).toBe(false);

    const reasonsText = result[0].reasons.join(" ").toLowerCase();
    expect(reasonsText).not.toContain("overtime");
  });
});

describe("getEscalationOptions — charge nurse", () => {
  beforeEach(() => vi.clearAllMocks());

  it("adds charge-qualified reason when original held charge and candidate qualifies", () => {
    setupQueues({
      calledOutAssignment: { isChargeNurse: true },
      // Level 4: charge has always required Level 4+ (was an inconsistent Level 3 fixture)
      candidates: [
        makeCandidate({ isChargeNurseQualified: true, icuCompetencyLevel: 4 }),
      ],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const eligible = result.filter((c) => c.isEligible);
    expect(eligible.length).toBeGreaterThan(0);

    const reasonsText = eligible[0].reasons.join(" ").toLowerCase();
    expect(reasonsText).toContain("charge");
  });

  it("marks an RN Level 3 charge-qualified candidate ineligible for a charge vacancy", () => {
    setupQueues({
      calledOutAssignment: { isChargeNurse: true },
      candidates: [
        makeCandidate({ isChargeNurseQualified: true, icuCompetencyLevel: 3 }),
      ],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const candidate = result.find((c) => c.staffId === CANDIDATE_ID);
    expect(candidate).toBeDefined();
    expect(candidate!.isEligible).toBe(false);
    expect(candidate!.ineligibilityReasons.some((r) => /charge/i.test(r))).toBe(
      true,
    );
  });

  it("marks an LPN Level 5 charge-qualified candidate ineligible for a charge vacancy", () => {
    // Vacancy left by a charge-flagged LPN, so an LPN candidate clears role ranking.
    setupQueues({
      calledOut: { role: "LPN", icuCompetencyLevel: 4 },
      calledOutAssignment: { isChargeNurse: true },
      candidates: [
        makeCandidate({
          role: "LPN",
          isChargeNurseQualified: true,
          icuCompetencyLevel: 5,
        }),
      ],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const candidate = result.find((c) => c.staffId === CANDIDATE_ID);
    expect(candidate).toBeDefined();
    expect(candidate!.isEligible).toBe(false);
  });

  it("marks candidate ineligible when original held charge but candidate does not qualify", () => {
    setupQueues({
      calledOutAssignment: { isChargeNurse: true },
      candidates: [makeCandidate({ isChargeNurseQualified: false })],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const candidate = result.find((c) => c.staffId === CANDIDATE_ID);
    expect(candidate).toBeDefined();
    expect(candidate!.isEligible).toBe(false);
    expect(candidate!.ineligibilityReasons.some((r) => /charge/i.test(r))).toBe(
      true,
    );
  });

  it("does not mark ineligible when original was NOT charge nurse", () => {
    setupQueues({
      calledOutAssignment: { isChargeNurse: false },
      candidates: [makeCandidate({ isChargeNurseQualified: false })],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const candidate = result.find((c) => c.staffId === CANDIDATE_ID);
    expect(candidate!.isEligible).toBe(true);
  });
});

describe("getEscalationOptions — overtime-last ordering rule", () => {
  beforeEach(() => vi.clearAllMocks());

  /**
   * Multi-candidate setup with per-candidate weekly hours. Unlike setupQueues,
   * weeklyRaw carries a distinct hours row per staff id so different candidates
   * can be OT or non-OT independently.
   *
   * .get() order: shiftRow, calledOut, calledOutAssignment,
   *   then per candidate: sched, (consecutive-day break = undefined)
   * .all() order: allStaff, existingAssignments, nearbyRaw, weeklyRaw,
   *   activeLeaves, then per candidate: weekendRows
   */
  function setupMulti(
    candidates: Array<Record<string, unknown> & { id: string; hours: number }>,
  ) {
    mockGet
      .mockReturnValueOnce(makeShiftRow()) // shiftRow
      .mockReturnValueOnce({ role: "RN", icuCompetencyLevel: 3 }) // calledOut
      .mockReturnValueOnce({ isChargeNurse: false }); // calledOutAssignment

    // Per candidate: schedule bounds, then one undefined to break the
    // consecutive-day walk.
    for (let i = 0; i < candidates.length; i++) {
      mockGet.mockReturnValueOnce({
        startDate: "2026-02-01",
        endDate: "2026-03-31",
      });
      mockGet.mockReturnValueOnce(undefined);
    }

    const weeklyRaw = candidates
      .filter((c) => c.hours > 0)
      .map((c) => ({
        staffId: c.id,
        status: "active",
        durationHours: c.hours,
      }));

    // PRN gap fix (2026-08-15): per-diem candidates are only eligible on
    // dates they offered, so prime availability for the fixture's shift date.
    const prnRows = candidates
      .filter((c) => c.employmentType === "per_diem")
      .map((c) => ({ staffId: c.id, availableDates: ["2026-03-10"] }));

    mockAll
      .mockReturnValueOnce(candidates.map((c) => makeCandidate(c))) // allStaff
      .mockReturnValueOnce([]) // existingAssignments
      .mockReturnValueOnce([]) // nearbyRaw
      .mockReturnValueOnce(weeklyRaw) // weeklyRaw
      .mockReturnValueOnce([]) // activeLeaves
      .mockReturnValueOnce(prnRows); // prnAvailability rows

    for (let i = 0; i < candidates.length; i++) {
      mockAll.mockReturnValueOnce([]); // weekendRows per candidate
    }
  }

  it("ranks an eligible non-OT per-diem above a higher-scored OT float", () => {
    // Float scores higher on tier bonus (30 vs 20), but at 36h+12h it is OT.
    // The per-diem at 24h stays straight-time and must therefore rank first.
    // OT float is listed FIRST in allStaff to prove the sort reorders it below.
    setupMulti([
      {
        id: "float-ot",
        firstName: "Fay",
        lastName: "Float",
        employmentType: "float",
        hours: 36,
      }, // 36 + 12 = 48 → OT
      {
        id: "prn-straight",
        firstName: "Pat",
        lastName: "Perdiem",
        employmentType: "per_diem",
        hours: 24,
      }, // 24 + 12 = 36 → not OT
    ]);

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const eligible = result.filter((c) => c.isEligible);

    expect(eligible.length).toBe(2);
    // Straight-time per-diem ranks first despite the float's higher tier score.
    expect(eligible[0].staffId).toBe("prn-straight");
    expect(eligible[0].wouldBeOvertime).toBe(false);
    expect(eligible[1].staffId).toBe("float-ot");
    expect(eligible[1].wouldBeOvertime).toBe(true);
  });

  it("orders an all-OT eligible list by score (float tier still wins among OT)", () => {
    // Both candidates cross 40h → both OT. Within the OT bucket the existing
    // score ordering applies, so the float (higher tier bonus) leads.
    setupMulti([
      {
        id: "prn-ot",
        firstName: "Pat",
        lastName: "Perdiem",
        employmentType: "per_diem",
        hours: 36,
      }, // OT
      {
        id: "float-ot",
        firstName: "Fay",
        lastName: "Float",
        employmentType: "float",
        hours: 36,
      }, // OT, higher tier score
    ]);

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const eligible = result.filter((c) => c.isEligible);

    expect(eligible.length).toBe(2);
    expect(eligible.every((c) => c.wouldBeOvertime)).toBe(true);
    // Float outscores per-diem, so it leads within the all-OT list.
    expect(eligible[0].staffId).toBe("float-ot");
    expect(eligible[1].staffId).toBe("prn-ot");
  });

  it("keeps float ahead of overtime-tier within the straight-time bucket", () => {
    // Neither crosses 40h → both straight-time. Float's tier bonus (30) beats
    // the overtime-tier full-timer's (10), so the float leads.
    setupMulti([
      {
        id: "ft-straight",
        firstName: "Ted",
        lastName: "Fulltime",
        employmentType: "full_time",
        hours: 12,
      }, // 12 + 12 = 24 → not OT
      {
        id: "float-straight",
        firstName: "Fay",
        lastName: "Float",
        employmentType: "float",
        hours: 12,
      }, // 12 + 12 = 24 → not OT
    ]);

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    const eligible = result.filter((c) => c.isEligible);

    expect(eligible.length).toBe(2);
    expect(eligible.every((c) => !c.wouldBeOvertime)).toBe(true);
    // Float wins on its tier bonus within the straight-time bucket.
    expect(eligible[0].staffId).toBe("float-straight");
    expect(eligible[1].staffId).toBe("ft-straight");
  });

  it("applies the OT rule within the eligible group without promoting it above ineligible partitioning", () => {
    // One eligible OT candidate + one eligible non-OT candidate: non-OT leads,
    // and both remain ahead of any ineligible candidate (partition preserved).
    setupMulti([
      {
        id: "float-ot",
        firstName: "Fay",
        lastName: "Float",
        employmentType: "float",
        hours: 36,
      }, // OT, eligible
      {
        id: "prn-straight",
        firstName: "Pat",
        lastName: "Perdiem",
        employmentType: "per_diem",
        hours: 24,
      }, // non-OT, eligible
    ]);

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    // All returned here are eligible; the straight-time one is first overall.
    expect(result[0].staffId).toBe("prn-straight");
    expect(result[0].isEligible).toBe(true);
  });
});

describe("getEscalationOptions — agency is always last", () => {
  beforeEach(() => vi.clearAllMocks());

  /**
   * Same queue shape as setupMulti above, with the called-out nurse's level
   * given, so a higher-level agency nurse can outscore a staff nurse.
   */
  function setupWithAgency(
    candidates: Array<Record<string, unknown> & { id: string; hours: number }>,
    calledOutLevel = 5,
  ) {
    mockGet
      .mockReturnValueOnce(makeShiftRow())
      .mockReturnValueOnce({ role: "RN", icuCompetencyLevel: calledOutLevel })
      .mockReturnValueOnce({ isChargeNurse: false });
    for (let i = 0; i < candidates.length; i++) {
      mockGet.mockReturnValueOnce({
        startDate: "2026-02-01",
        endDate: "2026-03-31",
      });
      mockGet.mockReturnValueOnce(undefined);
    }
    const weeklyRaw = candidates
      .filter((c) => c.hours > 0)
      .map((c) => ({
        staffId: c.id,
        status: "active",
        durationHours: c.hours,
      }));
    mockAll
      .mockReturnValueOnce(candidates.map((c) => makeCandidate(c)))
      .mockReturnValueOnce([])
      .mockReturnValueOnce([])
      .mockReturnValueOnce(weeklyRaw)
      .mockReturnValueOnce([])
      .mockReturnValueOnce([]);
    for (let i = 0; i < candidates.length; i++) {
      mockAll.mockReturnValueOnce([]);
    }
  }

  it("lists a staff nurse who would go into overtime above an agency nurse with no overtime", () => {
    // The agency nurse has no hours this week, so she is not on overtime; the
    // staff nurse is at 36h and this shift takes her to 48h. Agency costs more
    // than overtime, so the staff nurse is still listed first.
    setupWithAgency([
      {
        id: "agency-straight",
        firstName: "Ava",
        lastName: "Agency",
        employmentType: "agency",
        icuCompetencyLevel: 5,
        reliabilityRating: 5,
        hours: 0,
      },
      {
        id: "staff-ot",
        firstName: "Ted",
        lastName: "Fulltime",
        employmentType: "full_time",
        icuCompetencyLevel: 3,
        hours: 36,
      },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual([
      "staff-ot",
      "agency-straight",
    ]);
    expect(eligible[0].wouldBeOvertime).toBe(true);
    expect(eligible[1].wouldBeOvertime).toBe(false);
    // The agency nurse really does score higher: the order is the rule's doing.
    expect(eligible[1].score).toBeGreaterThan(eligible[0].score);
  });

  it("lists a lower-level staff nurse with no overtime above a Level 5 agency nurse", () => {
    setupWithAgency([
      {
        id: "agency-l5",
        firstName: "Ava",
        lastName: "Agency",
        employmentType: "agency",
        icuCompetencyLevel: 5,
        reliabilityRating: 5,
        hours: 0,
      },
      {
        id: "staff-l3",
        firstName: "Ted",
        lastName: "Fulltime",
        employmentType: "full_time",
        icuCompetencyLevel: 3,
        reliabilityRating: 3,
        hours: 24,
      },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual(["staff-l3", "agency-l5"]);
    expect(eligible[1].score).toBeGreaterThan(eligible[0].score);
  });

  it("leaves the agency nurse off the list of three when three staff nurses can cover", () => {
    setupWithAgency([
      {
        id: "agency-straight",
        employmentType: "agency",
        icuCompetencyLevel: 5,
        reliabilityRating: 5,
        hours: 0,
      },
      { id: "staff-a", employmentType: "full_time", hours: 36 },
      { id: "staff-b", employmentType: "full_time", hours: 36 },
      { id: "staff-c", employmentType: "part_time", hours: 36 },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.length).toBe(3);
    expect(eligible.some((c) => c.source === "agency")).toBe(false);
  });

  it("orders two agency nurses by score", () => {
    setupWithAgency([
      {
        id: "agency-l3",
        employmentType: "agency",
        icuCompetencyLevel: 3,
        hours: 0,
      },
      {
        id: "agency-l5",
        employmentType: "agency",
        icuCompetencyLevel: 5,
        hours: 0,
      },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual(["agency-l5", "agency-l3"]);
  });
});

describe("getEscalationOptions — a nurse already working that day is listed below those who can be assigned", () => {
  beforeEach(() => vi.clearAllMocks());

  /**
   * Same queue shape as setupMulti, plus a shift on the callout's own date for
   * each candidate marked `busy` (the page shows her as "Busy" with Assign
   * switched off; she stays in the eligible group).
   */
  function setupWithBusy(
    candidates: Array<
      Record<string, unknown> & { id: string; hours: number; busy?: boolean }
    >,
  ) {
    mockGet
      .mockReturnValueOnce(makeShiftRow())
      .mockReturnValueOnce({ role: "RN", icuCompetencyLevel: 3 })
      .mockReturnValueOnce({ isChargeNurse: false });
    for (let i = 0; i < candidates.length; i++) {
      mockGet.mockReturnValueOnce({
        startDate: "2026-02-01",
        endDate: "2026-03-31",
      });
      mockGet.mockReturnValueOnce(undefined);
    }
    const nearbyRaw = candidates
      .filter((c) => c.busy)
      .map((c) => ({
        staffId: c.id,
        status: "active",
        date: "2026-03-10", // the callout shift's own date
        startTime: "19:00",
        endTime: "07:00",
      }));
    const weeklyRaw = candidates
      .filter((c) => c.hours > 0)
      .map((c) => ({
        staffId: c.id,
        status: "active",
        durationHours: c.hours,
      }));
    mockAll
      .mockReturnValueOnce(candidates.map((c) => makeCandidate(c)))
      .mockReturnValueOnce([])
      .mockReturnValueOnce(nearbyRaw)
      .mockReturnValueOnce(weeklyRaw)
      .mockReturnValueOnce([])
      .mockReturnValueOnce([]);
    for (let i = 0; i < candidates.length; i++) {
      mockAll.mockReturnValueOnce([]);
    }
  }

  it("lists a Busy nurse with no overtime below a free nurse who would go into overtime", () => {
    setupWithBusy([
      {
        id: "busy-straight",
        employmentType: "full_time",
        hours: 12,
        busy: true,
      },
      { id: "free-ot", employmentType: "full_time", hours: 36 },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual([
      "free-ot",
      "busy-straight",
    ]);
    expect(eligible[0].isAvailable).toBe(true);
    expect(eligible[1].isAvailable).toBe(false);
    expect(eligible[1].wouldBeOvertime).toBe(false);
  });

  it("lists a Busy staff nurse below an agency nurse who can be assigned", () => {
    setupWithBusy([
      { id: "busy-staff", employmentType: "full_time", hours: 12, busy: true },
      { id: "free-agency", employmentType: "agency", hours: 0 },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual([
      "free-agency",
      "busy-staff",
    ]);
  });

  it("a Busy nurse does not take a place from a nurse who can be assigned", () => {
    // Three places. Two staff nurses are already working that day; two staff
    // nurses and one agency nurse are free. The three who can be assigned are
    // listed, in cost order, and the two Busy nurses are left off.
    setupWithBusy([
      { id: "busy-a", employmentType: "full_time", hours: 12, busy: true },
      { id: "busy-b", employmentType: "part_time", hours: 12, busy: true },
      { id: "free-agency", employmentType: "agency", hours: 0 },
      { id: "free-ot", employmentType: "full_time", hours: 36 },
      { id: "free-straight", employmentType: "full_time", hours: 12 },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual([
      "free-straight",
      "free-ot",
      "free-agency",
    ]);
  });

  it("keeps cost order among Busy nurses, after everyone who can be assigned", () => {
    setupWithBusy([
      { id: "busy-ot", employmentType: "full_time", hours: 36, busy: true },
      {
        id: "busy-straight",
        employmentType: "full_time",
        hours: 12,
        busy: true,
      },
      { id: "free-agency", employmentType: "agency", hours: 0 },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual([
      "free-agency",
      "busy-straight",
      "busy-ot",
    ]);
  });

  it("still lists a Busy nurse when nobody else is eligible", () => {
    setupWithBusy([
      { id: "busy-only", employmentType: "full_time", hours: 12, busy: true },
    ]);

    const eligible = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).filter(
      (c) => c.isEligible,
    );

    expect(eligible.map((c) => c.staffId)).toEqual(["busy-only"]);
    expect(eligible[0].isAvailable).toBe(false);
  });
});

describe("getEscalationOptions — empty / edge cases", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns [] when shift is not found", () => {
    mockGet.mockReturnValueOnce(undefined); // shiftRow not found

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result).toEqual([]);
  });

  it("returns [] when no staff are in the database", () => {
    setupQueues({ candidates: [] });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result).toEqual([]);
  });
});

describe("getEscalationOptions — cautions are not reasons", () => {
  beforeEach(() => vi.clearAllMocks());

  it("puts a weekend-load penalty in cautions, not reasons, for a weekend shift", () => {
    // 2026-03-14 is a Saturday. Three earlier weekends already worked.
    setupQueues({
      shiftRow: makeShiftRow({ date: "2026-03-14" }),
      weekendRows: [
        { date: "2026-02-07" },
        { date: "2026-02-14" },
        { date: "2026-02-21" },
      ],
    });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.cautions).toEqual([
      "Already scheduled on 3 weekends this period; this would add another",
    ]);
    expect(c.reasons.join(" ")).not.toMatch(/weekends this period/);
    expect(c.reasons.join(" ")).not.toContain("ranked down");
    expect(c.cautions.join(" ")).not.toContain("ranked down");
  });

  it("does not mark down weekend load for a weekday shift", () => {
    setupQueues({
      // default shift is Tuesday 2026-03-10
      weekendRows: [
        { date: "2026-02-07" },
        { date: "2026-02-14" },
        { date: "2026-02-21" },
      ],
    });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.weekendsThisPeriod).toBe(3);
    expect(c.cautions).toEqual([]);
  });

  it("leaves out the weekend that holds the shift being covered", () => {
    // Shift on Sunday 2026-03-15; the nurse already works Saturday 03-14 of the
    // same weekend plus two earlier weekends -> 2 other weekends, no penalty.
    setupQueues({
      shiftRow: makeShiftRow({ date: "2026-03-15" }),
      weekendRows: [
        { date: "2026-02-07" },
        { date: "2026-02-14" },
        { date: "2026-03-14" },
      ],
    });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.weekendsThisPeriod).toBe(2);
    expect(c.cautions).toEqual([]);
  });
});

describe("getEscalationOptions — same license first", () => {
  beforeEach(() => vi.clearAllMocks());

  const lpn = (overrides: Record<string, unknown> = {}) =>
    makeCandidate({ id: "lpn-1", role: "LPN", ...overrides });
  const rn = (overrides: Record<string, unknown> = {}) =>
    makeCandidate({ id: "rn-1", role: "RN", ...overrides });

  it("ranks an LPN above an otherwise identical RN for an LPN's place", () => {
    setupQueues({
      calledOut: { role: "LPN", icuCompetencyLevel: 3 },
      candidates: [rn(), lpn()],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result.map((c) => c.staffId)).toEqual(["lpn-1", "rn-1"]);
    expect(result[0].reasons).toContain(
      "Same license as the nurse being replaced",
    );
    expect(result[1].reasons).toContain("RN covering an LVN place");
    expect(result[1].reasons).not.toContain(
      "Same license as the nurse being replaced",
    );
    expect(result[0].score - result[1].score).toBe(6);
  });

  it("ids, scores and order do not depend on the hourly rates (null, or inverting the cost order)", () => {
    const run = (lpnRate: number | null, rnRate: number | null) => {
      vi.clearAllMocks();
      setupQueues({
        calledOut: { role: "LPN", icuCompetencyLevel: 3 },
        candidates: [rn({ hourlyRate: rnRate }), lpn({ hourlyRate: lpnRate })],
      });
      return getEscalationOptions(SHIFT_ID, CALLED_OUT_ID).map((c) => ({
        staffId: c.staffId,
        score: c.score,
        wouldBeOvertime: c.wouldBeOvertime,
      }));
    };
    const noRates = run(null, null);
    // The first-ranked LPN is the dearer one, the last-ranked RN the cheapest.
    const invertedCostOrder = run(95, 30);
    expect(noRates.map((c) => c.staffId)).toEqual(["lpn-1", "rn-1"]);
    expect(invertedCostOrder).toEqual(noRates);
  });

  it("still ranks a float RN above a per-diem LPN", () => {
    setupQueues({
      calledOut: { role: "LPN", icuCompetencyLevel: 3 },
      candidates: [
        lpn({ employmentType: "per_diem" }),
        rn({ employmentType: "float" }),
      ],
      prnRows: [{ staffId: "lpn-1", availableDates: ["2026-03-10"] }],
    });

    const result = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(result.map((c) => c.staffId)).toEqual(["rn-1", "lpn-1"]);
  });
});

describe("getEscalationOptions — warnings are cautions, not reasons", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a candidate below the called-out nurse's level has that as a caution", () => {
    setupQueues({
      calledOut: { role: "RN", icuCompetencyLevel: 5 },
      candidates: [makeCandidate({ icuCompetencyLevel: 3 })],
    });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.cautions).toContain(
      "Level 3/5 — below called-out nurse (Level 5)",
    );
    expect(c.reasons.join(" ")).not.toMatch(/below called-out/);
  });

  it("an agency candidate carries 'last resort' as a caution", () => {
    setupQueues({
      candidates: [makeCandidate({ employmentType: "agency" })],
    });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.cautions).toContain("Agency — last resort");
    expect(c.reasons.join(" ")).not.toMatch(/last resort/);
  });

  it("no reason reads as a warning", () => {
    setupQueues({
      calledOut: { role: "RN", icuCompetencyLevel: 5 },
      candidates: [makeCandidate({ icuCompetencyLevel: 3 })],
      hoursThisWeek: 30,
    });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.reasons.join(" ")).not.toMatch(
      /confirm|Already covering|below|last resort|ranked down/,
    );
  });

  it("an RN place gets no license reason lines (every candidate is an RN)", () => {
    setupQueues({ calledOut: { role: "RN", icuCompetencyLevel: 3 } });

    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.reasons.join(" ")).not.toMatch(/license|covering an? /);
  });
});

describe("getEscalationOptions — what the shift would cost with each candidate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("straight time: rate x shift hours, no overtime hours", () => {
    setupQueues({
      candidates: [makeCandidate({ hourlyRate: 42 })],
      hoursThisWeek: 0,
    });
    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.estimatedCost).toBe(504);
    expect(c.overtimeHours).toBe(0);
  });

  it("adds the overtime premium for this shift on top of the hours she already has", () => {
    // 36 h already + a 12 h shift: 8 of its hours are beyond 40.
    setupQueues({
      candidates: [makeCandidate({ hourlyRate: 42 })],
      hoursThisWeek: 36,
    });
    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.estimatedCost).toBe(672);
    expect(c.overtimeHours).toBe(8);
    expect(c.wouldBeOvertime).toBe(true);
  });

  it("an unknown rate is null cost and 0 overtime hours, never 0 dollars", () => {
    setupQueues({
      candidates: [makeCandidate({ hourlyRate: null })],
      hoursThisWeek: 36,
    });
    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.estimatedCost).toBeNull();
    expect(c.overtimeHours).toBe(0);
  });

  it("an ineligible candidate carries the figure too", () => {
    setupQueues({
      candidates: [makeCandidate({ hourlyRate: 42 })],
      calledOutAssignment: { isChargeNurse: true }, // she is not charge qualified
    });
    const [c] = getEscalationOptions(SHIFT_ID, CALLED_OUT_ID);
    expect(c.isEligible).toBe(false);
    expect(c.estimatedCost).toBe(504);
  });
});
