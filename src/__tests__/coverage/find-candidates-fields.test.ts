/**
 * Tests for findCandidatesForShift — specifically the new candidate fields
 * added in v1.4.34:
 *   - isChargeNurseQualified
 *   - weekendsThisPeriod
 *   - consecutiveDaysBeforeShift
 *   - OT text removed from reasons[] for overtime-tier candidates
 *   - Agency pseudo-candidate always has the correct field values
 *
 * Strategy:
 *  - Mock @/db with a fluent chain mock (identical approach to escalation tests)
 *  - Use a single float staff member to drive most tests
 *  - For agency tests: return no float/PRN/OT staff so only agency appears
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Hoisted mocks ─────────────────────────────────────────────────────────

const mockGet = vi.hoisted(() => vi.fn());
const mockAll = vi.hoisted(() => vi.fn());
// The unit table: a read of it returns the hospital's unit names directly, so
// it does not consume the sequence queued in mockAll (Unit Qualification
// resolves a nurse's stored units against these names).
const unitTableMock = vi.hoisted(() => ({ name: "u$name" }));
const mockPickups = vi.hoisted(() => vi.fn(() => 0));

// ─── Module mocks ──────────────────────────────────────────────────────────

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  ne: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  or: vi.fn(),
  isNotNull: vi.fn(),
  inArray: vi.fn(),
}));

// Stub the DB-touching fairness query; the adjustment math has its own tests
// (src/__tests__/coverage/scoring.test.ts). recentPickups=0 keeps these
// field-shape tests exercising real scoring with a neutral fairness input.
vi.mock("@/lib/coverage/scoring", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/coverage/scoring")>();
  return { ...actual, countRecentPickups: () => mockPickups() };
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
    homeUnit: "s$homeUnit",
    crossTrainedUnits: "s$crossTrained",
    flexHoursYearToDate: "s$flexYTD",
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
  prnAvailability: { staffId: "prn$staffId", availableDates: "prn$dates" },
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
}));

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

// The place check is the real one, on rows built in memory (helpers/place-data);
// what is left for the mocked database is each candidate's weekend count and
// run of days.
const mockPlace = vi.hoisted(() => vi.fn());
vi.mock("@/lib/coverage/place-data", () => ({ loadPlaceData: mockPlace }));

// ─── SUT (imported after mocks) ────────────────────────────────────────────

import { findCandidatesForShift } from "@/lib/coverage/find-candidates";
import { placeData } from "../helpers/place-data";

// ─── Constants ─────────────────────────────────────────────────────────────

const SHIFT_ID = "shift-001";
const UNIT = "ICU";

// ─── Factory helpers ───────────────────────────────────────────────────────

function makeShiftRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SHIFT_ID,
    date: "2026-03-10",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: UNIT,
    shiftType: "day",
    scheduleId: "sched-001",
    ...overrides,
  };
}

function makeFloatStaff(overrides: Record<string, unknown> = {}) {
  return {
    id: "float-staff-001",
    firstName: "Sam",
    lastName: "Rivera",
    role: "RN",
    employmentType: "float",
    icuCompetencyLevel: 3,
    isChargeNurseQualified: false,
    reliabilityRating: 4,
    isActive: true,
    homeUnit: UNIT, // matches shift unit → isQualified = true
    crossTrainedUnits: null,
    flexHoursYearToDate: 10,
    ...overrides,
  };
}

type Person = { id: string } & Record<string, unknown>;

/**
 * One scenario: the shift, the people on file and, for each of them in the order
 * they are scored (float, per diem, then regular staff), the weekend shifts and
 * the run of days before the shift that the database would return.
 */
function setup(
  candidates: Person[],
  {
    shift = makeShiftRow(),
    history = candidates.map(() => ({})),
    ...rest
  }: Partial<Omit<Parameters<typeof placeData>[0], "candidates">> & {
    history?: { weekendRows?: { date: string }[]; consecutiveDays?: number }[];
  } = {},
) {
  mockPlace.mockReturnValue(placeData({ shift, candidates, ...rest }));
  for (const { weekendRows = [], consecutiveDays = 0 } of history) {
    mockGet.mockReturnValueOnce({
      startDate: "2026-02-01",
      endDate: "2026-03-31",
    });
    for (let d = 0; d < consecutiveDays; d++)
      mockGet.mockReturnValueOnce({ id: `assign-d${d}` });
    mockGet.mockReturnValueOnce(undefined); // the run of days ends
    mockAll.mockReturnValueOnce(weekendRows);
  }
}

/** Exactly one float nurse on file. */
function setupFloatCandidate({
  floatStaff = makeFloatStaff(),
  weekendRows = [] as Array<{ date: string }>,
  consecutiveDays = 0,
  weeklyHours = 0,
} = {}) {
  setup([floatStaff], {
    hours: { [floatStaff.id]: weeklyHours },
    history: [{ weekendRows, consecutiveDays }],
  });
}

/** Nobody on file: only the agency pseudo-candidate is returned. */
function setupNoStaff() {
  setup([]);
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe("findCandidatesForShift — agency pseudo-candidate fields", () => {
  beforeEach(() => vi.clearAllMocks());

  it("always includes the agency pseudo-candidate when no other candidates exist", async () => {
    setupNoStaff();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    expect(candidates.some((c) => c.staffId === "agency")).toBe(true);
  });

  it("agency candidate has isChargeNurseQualified: false", async () => {
    setupNoStaff();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const agency = candidates.find((c) => c.staffId === "agency")!;
    expect(agency.isChargeNurseQualified).toBe(false);
  });

  it("agency candidate has weekendsThisPeriod: 0", async () => {
    setupNoStaff();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const agency = candidates.find((c) => c.staffId === "agency")!;
    expect(agency.weekendsThisPeriod).toBe(0);
  });

  it("agency candidate carries its cost note as a caution, not a reason", async () => {
    setupNoStaff();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const agency = candidates.find((c) => c.staffId === "agency")!;
    expect(agency.cautions).toEqual(["Higher cost option"]);
    expect(agency.reasons).not.toContain("Higher cost option");
  });

  it("agency candidate has consecutiveDaysBeforeShift: 0", async () => {
    setupNoStaff();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const agency = candidates.find((c) => c.staffId === "agency")!;
    expect(agency.consecutiveDaysBeforeShift).toBe(0);
  });

  it("returns empty candidates and empty steps when shift not found", async () => {
    mockPlace.mockReturnValue(null); // shift not found

    const { candidates, escalationStepsChecked } =
      await findCandidatesForShift(SHIFT_ID);
    expect(candidates).toEqual([]);
    expect(escalationStepsChecked).toEqual([]);
  });
});

describe("findCandidatesForShift — float candidate fields", () => {
  beforeEach(() => vi.clearAllMocks());

  it("float candidate has isChargeNurseQualified matching the staff record (false)", async () => {
    setupFloatCandidate({
      floatStaff: makeFloatStaff({ isChargeNurseQualified: false }),
    });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float");
    expect(float).toBeDefined();
    expect(float!.isChargeNurseQualified).toBe(false);
  });

  it("float candidate has isChargeNurseQualified matching the staff record (true)", async () => {
    setupFloatCandidate({
      floatStaff: makeFloatStaff({ isChargeNurseQualified: true }),
    });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float");
    expect(float).toBeDefined();
    expect(float!.isChargeNurseQualified).toBe(true);
  });

  it("float candidate has weekendsThisPeriod as a number", async () => {
    setupFloatCandidate({ weekendRows: [] });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(typeof float.weekendsThisPeriod).toBe("number");
  });

  it("float candidate weekendsThisPeriod counts a Saturday and its Sunday as one weekend", async () => {
    setupFloatCandidate({
      weekendRows: [
        { date: "2026-03-07" }, // Saturday
        { date: "2026-03-08" }, // Sunday
      ],
    });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.weekendsThisPeriod).toBe(1);
  });

  it("float candidate has consecutiveDaysBeforeShift as a number", async () => {
    setupFloatCandidate({ consecutiveDays: 0 });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(typeof float.consecutiveDaysBeforeShift).toBe("number");
  });

  it("float candidate consecutiveDaysBeforeShift reflects actual streak", async () => {
    setupFloatCandidate({ consecutiveDays: 3 });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.consecutiveDaysBeforeShift).toBe(3);
  });

  it("float candidate has isOvertime=true when hours pushed past 40h", async () => {
    setupFloatCandidate({ weeklyHours: 32 }); // 32 + 12 = 44 > 40

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float");
    expect(float).toBeDefined();
    expect(float!.isOvertime).toBe(true);
  });

  it("float candidate has isOvertime=false when hours stay under 40h", async () => {
    setupFloatCandidate({ weeklyHours: 20 }); // 20 + 12 = 32 ≤ 40

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float");
    expect(float).toBeDefined();
    expect(float!.isOvertime).toBe(false);
  });
});

describe("findCandidatesForShift — overtime-last ordering rule", () => {
  beforeEach(() => vi.clearAllMocks());

  function makePrnStaff(overrides: Record<string, unknown> = {}) {
    return {
      id: "prn-staff-001",
      firstName: "Pat",
      lastName: "Perdiem",
      role: "RN",
      employmentType: "per_diem",
      icuCompetencyLevel: 3,
      isChargeNurseQualified: false,
      reliabilityRating: 4,
      isActive: true,
      homeUnit: UNIT,
      crossTrainedUnits: null,
      flexHoursYearToDate: 10,
      ...overrides,
    };
  }

  /** One float and one PRN nurse, each with her own hours that week. */
  function setupFloatAndPrn(floatHours: number, prnHours: number) {
    const [float, prn] = [makeFloatStaff(), makePrnStaff()];
    setup([float, prn], {
      hours: { [float.id]: floatHours, [prn.id]: prnHours },
      prn: { [prn.id]: ["2026-03-10"] },
    });
  }

  it("ranks an eligible non-OT per-diem above a higher-scored OT float", async () => {
    // Float outscores the per-diem on tier bonus (30 vs 20), but at 36h+12h it
    // is OT. The per-diem at 12h stays straight-time and must rank first.
    setupFloatAndPrn(36, 12); // float → 48h (OT), prn → 24h (not OT)

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const real = candidates.filter((c) => c.staffId !== "agency");

    expect(real.length).toBe(2);
    expect(real[0].source).toBe("per_diem");
    expect(real[0].isOvertime).toBe(false);
    expect(real[1].source).toBe("float");
    expect(real[1].isOvertime).toBe(true);
  });

  /**
   * One float and one full-time nurse, each with her own hours that week. A
   * per-diem nurse is always isOvertime=false in this list, so an all-overtime
   * list needs these two tiers.
   */
  function setupFloatAndOvertime(floatHours: number, otHours: number) {
    const float = makeFloatStaff();
    const regular = makeFloatStaff({
      id: "ot-staff-001",
      firstName: "Drew",
      lastName: "Lee",
      employmentType: "full_time",
    });
    setup([float, regular], {
      hours: { [float.id]: floatHours, [regular.id]: otHours },
    });
  }

  it("orders an all-OT list by score (float tier bonus still wins)", async () => {
    // Both cross 40h → both OT. Within the OT bucket the score ordering holds,
    // so the float (tier bonus 30) leads the overtime-tier full-timer (10).
    setupFloatAndOvertime(36, 36); // both → 48h (OT)

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const real = candidates.filter((c) => c.staffId !== "agency");

    expect(real.length).toBe(2);
    expect(real.every((c) => c.isOvertime)).toBe(true);
    expect(real[0].source).toBe("float");
    expect(real[1].source).toBe("overtime");
  });

  it("keeps float ahead of the overtime tier within the straight-time bucket", async () => {
    // Neither crosses 40h → both straight-time. Float's tier bonus (30) beats
    // the overtime-tier full-timer's (10, plus the +10 non-OT bonus = 20), so
    // the float still leads within the straight-time bucket.
    setupFloatAndOvertime(12, 12); // both → 24h (not OT)

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const real = candidates.filter((c) => c.staffId !== "agency");

    expect(real.length).toBe(2);
    expect(real.every((c) => !c.isOvertime)).toBe(true);
    expect(real[0].source).toBe("float");
    expect(real[1].source).toBe("overtime");
  });

  it("never ranks agency above internal staff, even when every internal candidate is OT", async () => {
    // Agency costs 2-3x base pay — more than overtime's 1.5x — so the agency
    // pseudo-candidate must sort last even though it is itself straight-time.
    // (Without the agency-last rule, the OT-first bucket sort would put
    // "Request Agency Staff" at #1 in an all-OT field.)
    setupFloatAndOvertime(36, 36); // both internal candidates → 48h (OT)

    const { candidates } = await findCandidatesForShift(SHIFT_ID);

    expect(candidates.length).toBe(3);
    expect(candidates[0].source).toBe("float");
    expect(candidates[2].staffId).toBe("agency");
  });
});

describe("findCandidatesForShift — overtime tier: OT reasons removed", () => {
  beforeEach(() => vi.clearAllMocks());

  /** Exactly one full-time nurse on file. */
  function setupOvertimeCandidate({ hoursThisWeek = 32 } = {}) {
    const regular = makeFloatStaff({
      id: "ot-staff-001",
      firstName: "Drew",
      lastName: "Lee",
      employmentType: "full_time",
      reliabilityRating: 3,
    });
    setup([regular], { hours: { [regular.id]: hoursThisWeek } });
  }

  it("overtime tier reasons do not contain 'overtime' text", async () => {
    setupOvertimeCandidate({ hoursThisWeek: 32 });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const ot = candidates.find((c) => c.source === "overtime");
    const reasonsText = ot!.reasons.join(" ").toLowerCase();
    expect(reasonsText).not.toContain("overtime");
    expect(reasonsText).not.toContain("would be overtime");
    expect(reasonsText).not.toContain("extra shift");
  });

  it("overtime candidate still has isOvertime=true flag", async () => {
    setupOvertimeCandidate({ hoursThisWeek: 32 }); // 32 + 12 = 44 > 40

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const ot = candidates.find((c) => c.source === "overtime");
    expect(ot!.isOvertime).toBe(true);
  });
});

// ─── RN-only charge coverage ───────────────────────────────────────────────

describe("findCandidatesForShift — charge vacancy needs an RN", () => {
  beforeEach(() => vi.clearAllMocks());

  // Vacancy left by a charge-flagged LPN, so an LPN candidate clears the role
  // ranking and reaches the charge check.
  function queueChargeVacancy(floatStaff: Person, offered: boolean) {
    setup([floatStaff], {
      history: offered ? [{}] : [],
      original: { id: "called-out", role: "LPN", level: 4, charge: true },
    });
  }

  it("does not offer a charge-qualified Level 5 LVN for a charge vacancy", async () => {
    queueChargeVacancy(
      makeFloatStaff({
        role: "LPN",
        icuCompetencyLevel: 5,
        isChargeNurseQualified: true,
      }),
      false,
    );

    const { candidates } = await findCandidatesForShift(SHIFT_ID, "called-out");
    expect(candidates.some((c) => c.source === "float")).toBe(false);
  });

  it("offers a charge-qualified Level 4 RN for a charge vacancy", async () => {
    queueChargeVacancy(
      makeFloatStaff({
        role: "RN",
        icuCompetencyLevel: 4,
        isChargeNurseQualified: true,
      }),
      true,
    );

    const { candidates } = await findCandidatesForShift(SHIFT_ID, "called-out");
    expect(candidates.some((c) => c.source === "float")).toBe(true);
  });
});

describe("findCandidatesForShift — cautions are not reasons", () => {
  beforeEach(() => vi.clearAllMocks());

  function queueFloatOnSaturday(weekendRows: Array<{ date: string }>) {
    setup([makeFloatStaff()], {
      shift: makeShiftRow({ date: "2026-03-14" }),
      history: [{ weekendRows }],
    });
  }

  it("puts the weekend-load penalty in cautions for a weekend shift", async () => {
    queueFloatOnSaturday([
      { date: "2026-02-07" },
      { date: "2026-02-14" },
      { date: "2026-02-21" },
    ]);

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.cautions).toEqual([
      "Already scheduled on 3 weekends this period; this would add another",
    ]);
    expect(float.reasons.join(" ")).not.toMatch(/weekends this period/);
    for (const c of candidates) {
      expect(c.reasons.join(" ")).not.toContain("ranked down");
      expect(c.cautions.join(" ")).not.toContain("ranked down");
    }
  });

  it("does not mark down weekend load for a weekday shift", async () => {
    setupFloatCandidate({
      weekendRows: [
        { date: "2026-02-07" },
        { date: "2026-02-14" },
        { date: "2026-02-21" },
      ],
    });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.weekendsThisPeriod).toBe(3);
    expect(float.cautions).toEqual([]);
  });
});

describe("findCandidatesForShift — same license first", () => {
  beforeEach(() => vi.clearAllMocks());

  const lpn = (overrides: Record<string, unknown> = {}) =>
    makeFloatStaff({ id: "lpn-1", role: "LPN", ...overrides });
  const rn = (overrides: Record<string, unknown> = {}) =>
    makeFloatStaff({ id: "rn-1", role: "RN", ...overrides });

  const place = (role: string) => ({
    original: { id: "called-out", role, level: 3, charge: false },
  });

  it("ranks an LPN above an otherwise identical RN for an LPN's place", async () => {
    setup([rn(), lpn()], place("LPN"));

    const { candidates } = await findCandidatesForShift(SHIFT_ID, "called-out");
    const real = candidates.filter((c) => c.staffId !== "agency");
    expect(real.map((c) => c.staffId)).toEqual(["lpn-1", "rn-1"]);
    expect(real[0].reasons).toContain(
      "Same license as the nurse being replaced",
    );
    expect(real[1].reasons).toContain("RN covering an LVN place");
    expect(real[0].score - real[1].score).toBe(6);
  });

  it("ids, scores and order do not depend on the hourly rates (null, or inverting the cost order)", async () => {
    const run = async (lpnRate: number | null, rnRate: number | null) => {
      vi.clearAllMocks();
      setup(
        [rn({ hourlyRate: rnRate }), lpn({ hourlyRate: lpnRate })],
        place("LPN"),
      );
      const { candidates } = await findCandidatesForShift(
        SHIFT_ID,
        "called-out",
      );
      return candidates.map((c) => ({
        staffId: c.staffId,
        score: c.score,
        isOvertime: c.isOvertime,
      }));
    };
    const noRates = await run(null, null);
    // The first-ranked LPN is the dearer one, the last-ranked RN the cheapest.
    const invertedCostOrder = await run(95, 30);
    expect(noRates.map((c) => c.staffId)).toEqual(["lpn-1", "rn-1", "agency"]);
    expect(invertedCostOrder).toEqual(noRates);
  });

  it("still ranks a float RN above a per-diem LPN", async () => {
    setup([rn(), lpn({ employmentType: "per_diem" })], {
      ...place("LPN"),
      prn: { "lpn-1": ["2026-03-10"] },
    });

    const { candidates } = await findCandidatesForShift(SHIFT_ID, "called-out");
    const real = candidates.filter((c) => c.staffId !== "agency");
    expect(real.map((c) => c.staffId)).toEqual(["rn-1", "lpn-1"]);
  });

  it("an RN place gets no license reason lines (every candidate is an RN)", async () => {
    setup([rn()], place("RN"));

    const { candidates } = await findCandidatesForShift(SHIFT_ID, "called-out");
    const float = candidates.find((c) => c.staffId === "rn-1")!;
    expect(float.reasons.join(" ")).not.toMatch(/license|place/);
  });

  it("a plain unfilled shift (no nurse left the place) gets no license reason", async () => {
    setupFloatCandidate();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.reasons.join(" ")).not.toMatch(/license|place/);
  });
});

describe("findCandidatesForShift — callout warning is a caution, shown once", () => {
  beforeEach(() => vi.clearAllMocks());

  const WARNING =
    "Already covering one callout this week — confirm this is acceptable";
  const PICKUP = "Covered 1 extra shift in the last 14 days; rotating the ask";

  /** One float nurse; the nurse already has a callout_replacement this week. */
  function queueFloatCoveringCallout() {
    setup([makeFloatStaff()], {
      extraRows: [
        {
          staffId: "float-staff-001",
          date: "2026-03-14", // same week, days after the shift
          assignmentSource: "callout_replacement",
        },
      ],
    });
  }

  it("is a caution, not a reason", async () => {
    queueFloatCoveringCallout();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.cautions).toEqual([WARNING]);
    expect(float.reasons).not.toContain(WARNING);
    expect(float.reasons.join(" ")).not.toMatch(/confirm|Already covering/);
  });

  it("is not added a second time when the pickup caution is already there", async () => {
    mockPickups.mockReturnValueOnce(1);
    queueFloatCoveringCallout();

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.source === "float")!;
    expect(float.cautions).toEqual([PICKUP]);
    expect(float.reasons.join(" ")).not.toMatch(/confirm|Already covering/);
  });
});

describe("findCandidatesForShift — monthly on-call weekend check is UTC-safe", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a Saturday shift runs the on-call-weekend check in any time zone", async () => {
    // Saturday the 14th is on call; she was on call on Saturday the 7th.
    setup([makeFloatStaff()], {
      shift: makeShiftRow({ date: "2026-03-14", shiftType: "on_call" }),
      extraRows: [
        {
          staffId: "float-staff-001",
          date: "2026-03-07",
          shiftType: "on_call",
        },
      ],
      history: [],
    });

    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    expect(candidates.some((c) => c.source === "float")).toBe(false);
  });
});

describe("findCandidatesForShift — what the shift would cost with each candidate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("straight time: rate x shift hours, no overtime hours", async () => {
    setupFloatCandidate({
      floatStaff: makeFloatStaff({ hourlyRate: 42 }),
      weeklyHours: 0,
    });
    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.staffId === "float-staff-001")!;
    expect(float.estimatedCost).toBe(504);
    expect(float.overtimeHours).toBe(0);
  });

  it("adds the overtime premium for this shift on top of the hours she already has", async () => {
    // 36 h already + a 12 h shift: 8 of its hours are beyond 40.
    setupFloatCandidate({
      floatStaff: makeFloatStaff({ hourlyRate: 42 }),
      weeklyHours: 36,
    });
    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.staffId === "float-staff-001")!;
    expect(float.estimatedCost).toBe(672); // 504 + 0.5 x 42 x 8
    expect(float.overtimeHours).toBe(8);
  });

  it("an unknown rate is null cost and 0 overtime hours, never 0 dollars", async () => {
    setupFloatCandidate({
      floatStaff: makeFloatStaff({ hourlyRate: null }),
      weeklyHours: 36,
    });
    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.staffId === "float-staff-001")!;
    expect(float.estimatedCost).toBeNull();
    expect(float.overtimeHours).toBe(0);
  });

  it("a staff row without the rate column value (undefined) is also unknown", async () => {
    setupFloatCandidate({ floatStaff: makeFloatStaff() });
    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const float = candidates.find((c) => c.staffId === "float-staff-001")!;
    expect(float.estimatedCost).toBeNull();
    expect(float.overtimeHours).toBe(0);
  });

  it("the agency placeholder is not a person: no rate, no overtime hours", async () => {
    setupNoStaff();
    const { candidates } = await findCandidatesForShift(SHIFT_ID);
    const agency = candidates.find((c) => c.staffId === "agency")!;
    expect(agency.estimatedCost).toBeNull();
    expect(agency.overtimeHours).toBe(0);
  });
});
